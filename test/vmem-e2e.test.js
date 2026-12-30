import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { decodeChunkedBlob } from '../src/vmem-core/blob.js'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const fixture = path.join(repo, 'test', 'fixtures', 'e2e-mock')

function runDsh(args, { home, cwd, extraEnv = {} }) {
  const result = spawnSync('dsh', args, {
    cwd,
    env: { ...process.env, DSH_HOME: home, ...extraEnv },
    encoding: 'utf8',
    timeout: 300000,
  })
  assert.equal(
    result.status,
    0,
    `dsh ${args.join(' ')} failed\n${result.error ?? ''}\n${result.stdout ?? ''}\n${result.stderr ?? ''}`
  )
  return result
}

test('real DSH profile folds, recalls, and reads a ref', {
  skip: process.env.DSH_E2E === '1' ? false : 'set DSH_E2E=1 to run the real CLI integration test',
}, () => {
  const root = mkdtempSync(path.join(repo, '.vmem-e2e-'))
  const home = path.join(root, 'home')
  const cwd = path.join(root, 'work')
  mkdirSync(home, { recursive: true })
  mkdirSync(cwd, { recursive: true })
  try {
    runDsh(['plugin', '--profile', 'e2e', 'add', `file:${repo}`], { home, cwd })
    runDsh(
      [
        'plugin',
        '--profile',
        'e2e',
        'add',
        '@deepseek-ai/dsh-headless@0.3.0-rc.4',
        '@deepseek-ai/dsh-sdk-preset@0.3.0-rc.4',
        `file:${fixture}`,
      ],
      { home, cwd }
    )

    const profileDir = path.join(home, 'profiles', 'e2e')
    const packagePath = path.join(profileDir, 'package.json')
    const profilePackage = JSON.parse(readFileSync(packagePath, 'utf8'))
    profilePackage.dsh ??= {}
    profilePackage.dsh.profile ??= {}
    profilePackage.dsh.profile.bundles = [
      '@deepseek-ai/dsh-base',
      '@deepseek-ai/dsh-headless',
      '@deepseek-ai/dsh-sdk-preset',
      'dsh-vmem',
      'dsh-vmem-e2e-mock',
    ]
    writeFileSync(packagePath, `${JSON.stringify(profilePackage, null, 2)}\n`)
    writeFileSync(
      path.join(profileDir, 'cordis.patch.yml'),
      `- insert:\n    - id: dsh-vmem\n      name: dsh-vmem\n- id: agent-default-model\n  config:\n    provider: e2e-mock\n    model: mock\n`
    )

    const result = runDsh(['--profile', 'e2e', '--json', 'hello e2e'], {
      home,
      cwd,
      extraEnv: {
        VMEM_MODE: 'local',
        VMEM_LOCAL_HIGH_WATER: '0.1',
        VMEM_MIN_BATCH_TOKENS: '1',
        VMEM_MIN_REQUESTS_BETWEEN: '0',
        VMEM_FIRST_FOLD_SCALE: '1',
        VMEM_HOT_WINDOW: '0',
      },
    })
    assert.doesNotMatch(
      result.stderr,
      /did not activate|NO_ADAPTER|skipping profile bundle|failed to import/
    )
    const events = result.stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    const final = events.find((event) => event.type === 'final')
    assert.ok(final, 'the CLI did not emit a final event')
    assert.match(final.text, /E2E_REPLY:/)
    for (const tool of ['e2e_large', 'vmem_recall', 'read_ref']) {
      const call = events.find((event) => event.type === 'tool_call' && event.tool === tool)
      assert.ok(call, `missing ${tool} call`)
      assert.ok(
        events.some(
          (event) =>
            event.type === 'tool_result' &&
            event.callId === call.callId &&
            event.status === 'completed'
        ),
        `missing completed ${tool} result`
      )
    }

    const store = path.join(cwd, '.dsh', 'vmem', final.sessionId)
    const metrics = readFileSync(path.join(store, 'metrics.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    assert.ok(
      metrics.some((entry) => entry.didFlush && entry.flushCount >= 1),
      'VMEM did not record a fold'
    )
    const checkpoint = JSON.parse(readFileSync(path.join(store, 'checkpoint.json'), 'utf8'))
    assert.match(checkpoint.foldedMap['e2e-large-call'] ?? '', /Paged out #obs_001/)
    const anchors = readFileSync(path.join(store, 'refs', 'manifest.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
    const anchor = anchors.find((entry) => entry.refId === 'obs_001')
    assert.ok(anchor, 'obs_001 is missing from the ref manifest')
    const ref = decodeChunkedBlob(readFileSync(path.join(store, 'blobs', `${anchor.sha256}.zst`)))
    assert.match(ref, /E2E_LARGE_MARKER:/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
