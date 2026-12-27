import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import { VmemRuntime } from '../lib/vmem-runtime.js'

function tempRoot() {
  return mkdtempSync(path.join(process.cwd(), '.vmem-test-'))
}

function fakeSession(root) {
  const events = [
    {
      seq: 1,
      type: 'user/message',
      data: { message: { role: 'user', content: [{ type: 'text', text: 'task' }] } },
    },
    {
      seq: 2,
      type: 'assistant/message',
      data: {
        message: {
          role: 'assistant',
          content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"path":"a.txt"}' }],
        },
      },
    },
    {
      seq: 3,
      type: 'tool/result',
      data: {
        message: {
          role: 'tool',
          toolCallId: 'c1',
          content: [{ type: 'text', text: 'archived payload '.repeat(100) }],
        },
      },
    },
  ]
  const session = {
    id: 'session-1',
    header: { cwd: root },
    surface: { nodes: [1, 2, 3] },
    async readEvents() {
      return events
    },
    deriveEventMessage(event) {
      return event.data.message
    },
    deriveMessages() {
      return this.surface.nodes.map((seq) => events.find((event) => event.seq === seq).data.message)
    },
    requestHeader() {
      return { config: { provider: 'test', model: 'test' }, tools: [] }
    },
    requestContext() {
      return { provider: 'test', model: 'test', contextWindow: 100000 }
    },
    append(inputs) {
      for (const [type, data, opts] of inputs) {
        const seq = events.length + 1
        const event = {
          seq,
          type,
          data,
          surfaceOp: opts.surfaceOp,
          sourceEventSeqs: opts.sourceEventSeqs,
        }
        events.push(event)
        const at = this.surface.nodes.indexOf(opts.surfaceOp.startSeq)
        this.surface.nodes[at] = seq
      }
      return []
    },
  }
  return session
}

function runtime(root) {
  return new VmemRuntime(
    { logger: { warn() {} } },
    {
      storageRoot: root,
      hotWindowTurns: 0,
      minBatchTokens: 1,
      minimumRequestsSinceCompaction: 0,
      stableGeneration: false,
      enableHsaEmptyWrap: false,
    }
  )
}

test('VMEM folding appends a registered replacement and survives restart', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const first = runtime(root)
  const result = await first.forceFold(session)
  assert.equal(result.foldedCount, 1)
  assert.equal(session.surface.nodes.length, 3)
  const replacement = (await session.readEvents()).at(-1)
  assert.equal(replacement.surfaceOp.op, 'replace')
  assert.match(replacement.data.message.content[0].text, /Paged out #obs_001/)
  assert.ok(existsSync(path.join(root, 'session-1', 'checkpoint.json')))
  assert.match(await first.readRef(session, { refId: 'obs_001' }), /archived payload/)

  const second = runtime(root)
  const engine = await second.engineFor(session)
  assert.equal(engine.getFoldedMap().c1, replacement.data.message.content[0].text)
  assert.match(await second.readRef(session, { refId: 'obs_001' }), /archived payload/)
})

test('VMEM HSA wrapping happens after the downstream tool policy', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = new VmemRuntime(
    { logger: { warn() {} } },
    { storageRoot: root, enableHsaEmptyWrap: true }
  )
  const exec = { callId: 'c2', name: 'grep', arguments: {}, agent: { session } }
  const decision = await vmem.recordToolResult(
    exec,
    { content: [], isError: false },
    { kind: 'accept', content: [] }
  )
  assert.match(decision.content[0].text, /EMPTY_RESULT/)
})

test('VMEM leaves downstream value replacements untouched', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = new VmemRuntime({ logger: { warn() {} } }, { storageRoot: root })
  const exec = { callId: 'c2', name: 'grep', arguments: {}, agent: { session } }
  const decision = { kind: 'accept', value: { replaced: true } }
  assert.equal(
    await vmem.recordToolResult(exec, { content: [], isError: false }, decision),
    decision
  )
})

test('VMEM overflow delegation calls the next handler only once', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = new VmemRuntime({ logger: { warn() {} } }, { storageRoot: root })
  let calls = 0
  const next = async () => {
    calls += 1
    throw new Error('downstream failed')
  }
  await assert.rejects(
    vmem.requestError(
      {
        agent: { session },
        failure: { code: 'CONTEXT_LENGTH' },
        signal: new AbortController().signal,
      },
      next
    ),
    /downstream failed/
  )
  assert.equal(calls, 1)
})

test('VMEM uses the configured context window when the route has no capacity', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  session.requestContext = () => ({})
  const vmem = new VmemRuntime(
    { logger: { warn() {} } },
    { storageRoot: root, contextWindow: 12345 }
  )
  const engine = await vmem.engineFor(session)
  const { runtimeInfo } = await vmem.projection(session, engine)
  assert.equal(runtimeInfo.contextWindow, 12345)
})

test('VMEM reserves output tokens and honors the configured window cap', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  session.requestContext = () => ({ contextWindow: 100000 })
  session.requestHeader = () => ({
    config: { provider: 'test', model: 'test', maxTokens: 20000 },
    tools: [],
  })
  const vmem = new VmemRuntime(
    { logger: { warn() {} } },
    { storageRoot: root, contextWindow: 90000 }
  )
  const engine = await vmem.engineFor(session)
  const { runtimeInfo } = await vmem.projection(session, engine)
  assert.equal(runtimeInfo.contextWindow, 80000)
})

test('VMEM pre-step uses the current model selection instead of the previous request route', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  session.requestHeader = () => ({
    config: { provider: 'old', model: 'old', maxTokens: 1000 },
    tools: [],
  })
  session.requestContext = () => ({ contextWindow: 50000 })
  const vmem = new VmemRuntime(
    {
      logger: { warn() {} },
      llm: {
        resolveModelInfo: async () => ({
          context: { contextWindow: 120000 },
          defaultMaxTokens: 10000,
        }),
      },
    },
    { storageRoot: root }
  )
  const engine = await vmem.engineFor(session)
  const { runtimeInfo } = await vmem.projection(session, engine, { provider: 'new', model: 'new' })
  assert.equal(runtimeInfo.provider, 'new')
  assert.equal(runtimeInfo.modelId, 'new')
  assert.equal(runtimeInfo.contextWindow, 110000)
})

test('VMEM overflow retry returns a retry decision without delegating', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = runtime(root)
  let calls = 0
  const decision = await vmem.requestError(
    {
      agent: { session },
      failure: { code: 'CONTEXT_LENGTH' },
      signal: new AbortController().signal,
    },
    async () => {
      calls += 1
    }
  )
  assert.deepEqual(decision, { kind: 'retry' })
  assert.equal(calls, 0)
})

test('VMEM folding remains active when compaction interception is delegated', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = new VmemRuntime(
    { logger: { warn() {} } },
    {
      storageRoot: root,
      hotWindowTurns: 0,
      minBatchTokens: 1,
      minimumRequestsSinceCompaction: 0,
      stableGeneration: false,
      compaction: { enabled: false, mode: 'delegate' },
    }
  )
  let calls = 0
  await vmem.preStep(
    {
      agent: { session },
      signal: new AbortController().signal,
      modelSelection: { provider: 'test', model: 'test' },
    },
    async () => {
      calls += 1
    }
  )
  assert.equal(calls, 1)
  assert.ok((await session.readEvents()).some((event) => event.surfaceOp?.op === 'replace'))
})

test('VMEM projection uses the injected route token measurement', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = new VmemRuntime(
    {
      logger: { warn() {} },
      tokenMeter: {
        async measure() {
          return { baseline: { tokens: 4321 } }
        },
      },
    },
    { storageRoot: root }
  )
  const engine = await vmem.engineFor(session)
  const { runtimeInfo } = await vmem.projection(session, engine)
  assert.equal(runtimeInfo.measuredTokens, 4321)
})

test('VMEM does not duplicate a string-content folded handle on restart', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const first = runtime(root)
  await first.forceFold(session)
  const replacement = (await session.readEvents()).at(-1)
  replacement.data.message.content = replacement.data.message.content[0].text
  const before = (await session.readEvents()).length
  const second = runtime(root)
  await second.engineFor(session)
  assert.equal((await session.readEvents()).length, before)
})

test('VMEM delegates overflow when folding cannot append a surface replacement', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = runtime(root)
  vmem.syncFolds = async () => 0
  let calls = 0
  const decision = await vmem.requestError(
    {
      agent: { session },
      failure: { code: 'CONTEXT_LENGTH' },
      signal: new AbortController().signal,
    },
    async () => {
      calls += 1
      return { kind: 'delegate' }
    }
  )
  assert.equal(calls, 1)
  assert.deepEqual(decision, { kind: 'delegate' })
  const engine = await vmem.engineFor(session)
  assert.equal(engine.nextRefSeq, 2)
})

test('VMEM caps overflow retries and resets after assistant success or idle', async (t) => {
  const root = tempRoot()
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const session = fakeSession(root)
  const vmem = runtime(root)
  const engine = await vmem.engineFor(session)
  engine.canEmergencyFold = () => ({ canFold: true })
  engine.forceBatchFold = () => ({ didFlush: true })
  vmem.projection = async () => ({ messages: [], runtimeInfo: {} })
  vmem.syncFolds = async () => 1
  vmem.persist = () => {}
  const payload = {
    agent: { session },
    failure: { code: 'CONTEXT_WINDOW_EXCEEDED' },
    signal: new AbortController().signal,
  }
  const next = async () => ({ kind: 'delegate' })
  assert.deepEqual(await vmem.requestError(payload, next), { kind: 'retry' })
  assert.deepEqual(await vmem.requestError(payload, next), { kind: 'delegate' })
  vmem.sessionEvent(session, { type: 'assistant/message' })
  assert.deepEqual(await vmem.requestError(payload, next), { kind: 'retry' })

  const hooks = {}
  vmem.ctx.on = (name, fn) => {
    hooks[name] = fn
  }
  vmem.registerHooks()
  hooks['agent/status']({ agent: { session }, status: 'idle' })
  assert.deepEqual(await vmem.requestError(payload, next), { kind: 'retry' })
})
