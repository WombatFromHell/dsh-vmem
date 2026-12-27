import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { VmemRuntime } from '../lib/vmem-runtime.js'

function setup(t) {
  const root = mkdtempSync(path.join(process.cwd(), '.vmem-hooks-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const hooks = {}
  const ctx = {
    logger: { warn() {} },
    on(name, fn) {
      hooks[name] = fn
    },
  }
  const message = { role: 'user', content: [{ type: 'text', text: 'task' }] }
  const events = [{ seq: 1, type: 'user/message', data: { message } }]
  const session = {
    id: 'session-hooks',
    header: { cwd: root },
    surface: { nodes: [1] },
    async readEvents() {
      return events
    },
    deriveEventMessage(event) {
      return event.data.message
    },
    deriveMessages() {
      return events.map((event) => event.data.message)
    },
    requestHeader() {
      return { config: { provider: 'test', model: 'test', maxTokens: 100 }, tools: [] }
    },
    requestContext() {
      return { contextWindow: 10000 }
    },
  }
  return { root, hooks, ctx, session, events, message }
}

test('VMEM registers request, session, tool, and pre-step lifecycle hooks', (t) => {
  const { root, hooks, ctx } = setup(t)
  new VmemRuntime(ctx, { storageRoot: root }).registerHooks()
  for (const name of [
    'agent/pre-step',
    'agent/request-error',
    'agent/request',
    'session/event',
    'tools/post-execute',
  ]) {
    assert.equal(typeof hooks[name], 'function', name)
  }
})

test('VMEM request hook records own-cache metrics and delegates once', async (t) => {
  const { root, hooks, ctx, session } = setup(t)
  const runtime = new VmemRuntime(ctx, { storageRoot: root })
  runtime.registerHooks()
  let calls = 0
  const result = await hooks['agent/request'](
    { agent: { session }, config: { provider: 'test', model: 'test' } },
    async () => {
      calls += 1
      return 'next'
    }
  )
  assert.equal(result, 'next')
  assert.equal(calls, 1)
  const metrics = path.join(root, 'session-hooks', 'metrics.jsonl')
  assert.ok(existsSync(metrics))
  assert.match(readFileSync(metrics, 'utf8'), /"turn":1/)
})

test('VMEM session event calibrates chars per token from assistant usage', async (t) => {
  const { root, hooks, ctx, session, events } = setup(t)
  const runtime = new VmemRuntime(ctx, { storageRoot: root })
  runtime.registerHooks()
  const assistant = {
    role: 'assistant',
    content: [{ type: 'text', text: 'x'.repeat(8000) }],
    usage: { inputTokens: 800, cacheReadTokens: 100, cacheWriteTokens: 100 },
  }
  events.push({ seq: 2, type: 'assistant/message', data: { message: assistant } })
  session.surface.nodes.push(2)
  await hooks['session/event'](session, events[1])
  const engine = await runtime.engineFor(session)
  const { runtimeInfo } = await runtime.projection(session, engine)
  assert.equal(runtimeInfo.charsPerToken, 4.9)
  runtime.persist(engine)
  const restarted = new VmemRuntime(ctx, { storageRoot: root })
  const restartedEngine = await restarted.engineFor(session)
  const restartedProjection = await restarted.projection(session, restartedEngine)
  assert.equal(restartedProjection.runtimeInfo.charsPerToken, 4.9)
})

test('VMEM aborted pre-step and overflow hooks delegate without work', async (t) => {
  const { root, hooks, ctx } = setup(t)
  const runtime = new VmemRuntime(ctx, { storageRoot: root })
  runtime.registerHooks()
  let calls = 0
  const next = async () => {
    calls += 1
    return 'next'
  }
  const controller = new AbortController()
  controller.abort()
  const signal = controller.signal
  assert.equal(await hooks['agent/pre-step']({ signal }, next), 'next')
  assert.equal(
    await hooks['agent/request-error']({ signal, failure: { code: 'CONTEXT_LENGTH' } }, next),
    'next'
  )
  assert.equal(calls, 2)
})
