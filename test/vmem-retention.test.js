import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, existsSync, utimesSync } from 'node:fs'
import path from 'node:path'
import { VmemRuntime } from '../lib/vmem-runtime.js'

test('VMEM prunes expired session stores but preserves the active session', async (t) => {
  const root = mkdtempSync(path.join(process.cwd(), '.vmem-retention-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const old = path.join(root, 'old-session')
  mkdirSync(old, { recursive: true })
  const oldTime = new Date(Date.now() - 3 * 86400000)
  utimesSync(old, oldTime, oldTime)
  mkdirSync(path.join(root, 'active-session'), { recursive: true })
  const session = {
    id: 'active-session',
    header: { cwd: root },
    surface: { nodes: [] },
    async readEvents() {
      return []
    },
  }
  const runtime = new VmemRuntime(
    { logger: { warn() {} } },
    { storageRoot: root, retentionDays: 1 }
  )
  await runtime.engineFor(session)
  assert.equal(existsSync(old), false)
  assert.equal(existsSync(path.join(root, 'active-session')), true)
})
