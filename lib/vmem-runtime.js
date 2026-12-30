// DSH lifecycle adapter for the Pi-agnostic VirtualContextEngine.
// The engine owns folding state; this module only translates DSH messages,
// appends registered surface replacements, and persists checkpoints.

import path from 'node:path'
import { createHash } from 'node:crypto'
import { VirtualContextEngine } from '../src/vmem-core/engine.js'
import { OwnCacheMeter } from '../src/vmem-core/meter.js'
import { extractArtifactInfo, VirtualContextStore } from '../src/vmem-core/store.js'
import { estimateMessagesTokens, estimateTextTokens } from '../src/vmem-core/gate.js'
import { resolveVmemConfig } from '../src/vmem-core/config.js'
import { toVmemMessage, toVmemContent } from './vmem-adapter.js'
import { readCheckpoint, writeCheckpoint } from './vmem-state.js'
import { surfaceEventsFromEvents } from './session-source.js'

const MAX_OVERFLOW_RETRIES = 1
const HANDLE_REF = /^\[Paged out #(obs_\d+) \|/
const HANDLE_CALL = /Call read_ref\("(obs_\d+)"\)/

function textHandle(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || content.length !== 1) return undefined
  const block = content[0]
  return block?.type === 'text' && typeof block.text === 'string' ? block.text : undefined
}

function refIdFromHandle(handle) {
  if (typeof handle !== 'string') return undefined
  const first = HANDLE_REF.exec(handle)
  const second = HANDLE_CALL.exec(handle)
  return first && second && first[1] === second[1] ? first[1] : undefined
}

function pruneMissingRefs(engine) {
  for (const [toolCallId, handle] of Object.entries(engine.foldedMap)) {
    const refId = refIdFromHandle(handle)
    let found = false
    try {
      found = Boolean(refId && engine.refs[refId] && engine.store.readRef(refId).found)
    } catch {
      /* an unsafe or missing ref is not a valid folded handle */
    }
    if (!found) delete engine.foldedMap[toolCallId]
  }
}

function isAppendUserEvent(event) {
  return event?.type === 'user/message' && event.surfaceOp?.op !== 'replace'
}

export class VmemRuntime {
  constructor(ctx, config = {}) {
    this.ctx = ctx
    this.config = config
    this.engines = new Map()
    this.pending = new Map()
    this.meters = new Map()
    this.charsPerToken = new Map()
    this.flushPending = new Set()

    this.overflowRetries = new Map()
  }

  warn(error, message) {
    this.ctx.logger?.warn?.(`${message}: ${error instanceof Error ? error.message : String(error)}`)
  }

  configFor(session) {
    const resolved = resolveVmemConfig(this.config, process.env)
    return {
      ...resolved,
      charsPerToken: this.charsPerToken.get(session.id) ?? resolved.charsPerToken ?? 4,
      storageRoot:
        this.config.storageRoot ||
        process.env.VMEM_STORAGE_ROOT ||
        path.join(session.header?.cwd || process.cwd(), '.dsh', 'vmem'),
    }
  }

  async engineFor(session) {
    const existing = this.engines.get(session.id)
    if (existing?.session === session) return existing.engine
    if (this.pending.has(session.id)) return this.pending.get(session.id)
    const promise = this.initialize(session).finally(() => this.pending.delete(session.id))
    this.pending.set(session.id, promise)
    return promise
  }

  async initialize(session) {
    const engine = new VirtualContextEngine({
      ...this.configFor(session),
      sessionId: session.id,
    })
    try {
      VirtualContextStore.pruneExpiredSessions(
        engine.store.storageRoot,
        engine.config.retentionDays * 86400000,
        session.id
      )
    } catch (error) {
      this.warn(error, `dsh-vmem: retention pruning failed for ${session.id}`)
    }
    try {
      const saved = readCheckpoint(engine.store)
      if (saved) {
        const savedRatio = saved.vmemRuntime?.charsPerToken
        if (Number.isFinite(savedRatio) && savedRatio > 0)
          this.charsPerToken.set(session.id, savedRatio)
        engine.restoreFromCheckpoints([saved])
        pruneMissingRefs(engine)
      }
    } catch (error) {
      this.warn(error, `dsh-vmem: ignoring unreadable checkpoint for ${session.id}`)
    }
    const events = await session.readEvents()
    this.recoverFromEvents(engine, session, events)
    this.engines.set(session.id, { session, engine })
    try {
      await this.syncFolds(session, engine, events)
    } catch (error) {
      this.warn(error, `dsh-vmem: could not reconcile folded surface for ${session.id}`)
    }
    return engine
  }

  /** Recover refs and folded handles from replacement events if the sidecar is absent/stale. */
  recoverFromEvents(engine, session, events) {
    const toolNames = new Map()
    const toolInputs = new Map()
    for (const event of events) {
      if (event.type !== 'assistant/message') continue
      let msg
      try {
        msg = session.deriveEventMessage(event)
      } catch {
        continue
      }
      const pi = toVmemMessage(msg, toolNames, { includeReasoning: true })
      if (pi?.role !== 'assistant') continue
      for (const block of pi.content) {
        if (block.type === 'toolCall' && typeof block.id === 'string') {
          toolInputs.set(block.id, block.arguments ?? {})
        }
      }
    }

    const current = new Set((session.surface?.nodes ?? []).map(Number))
    let userCount = 0
    for (const event of events) {
      if (isAppendUserEvent(event)) userCount += 1
      if (event.type !== 'tool/result' || event.surfaceOp?.op !== 'replace') continue
      let msg
      try {
        msg = session.deriveEventMessage(event)
      } catch {
        continue
      }
      if (msg?.role !== 'tool' || typeof msg.toolCallId !== 'string') continue
      const handle = textHandle(msg.content)
      const refId = refIdFromHandle(handle)
      if (!refId) continue
      let read
      try {
        read = engine.store.readRef(refId)
      } catch {
        continue
      }
      if (!read.found) continue
      const toolCallId = msg.toolCallId
      const previous = engine.refs[refId]
      const toolName =
        typeof previous?.toolName === 'string'
          ? previous.toolName
          : (toolNames.get(toolCallId) ?? 'tool')
      let info
      try {
        info = extractArtifactInfo(toolName, toolInputs.get(toolCallId) ?? {})
      } catch {
        continue
      }
      const createdAt = previous?.createdAt ?? new Date().toISOString()
      const contentSha256 = createHash('sha256').update(read.text, 'utf8').digest('hex')
      const record = previous ?? {
        refId,
        toolCallId,
        toolName,
        artifactKey: info.artifactKey,
        summaryTarget: info.summaryTarget,
        filePath: engine.store.getBlobPath(contentSha256),
        lines: read.totalLines,
        bytes: Buffer.byteLength(read.text, 'utf8'),
        estimatedTokens: estimateTextTokens(read.text),
        isError: false,
        foldable: true,
        createdAt,
        handle,
        contentSha256,
      }
      record.handle = handle
      engine.refs[refId] = record
      engine.toolCallToRef[toolCallId] = refId
      if (current.has(Number(event.seq))) engine.foldedMap[toolCallId] = handle
      if (!engine.manifest.some((entry) => entry.refId === refId)) {
        engine.manifest.push({
          seq: Number(refId.slice(4)),
          refId,
          toolCallId,
          toolName: record.toolName,
          artifactKey: record.artifactKey,
          summaryTarget: record.summaryTarget,
          lines: record.lines,
          bytes: record.bytes,
          isError: false,
          status: 'folded',
          timestamp: createdAt,
        })
      }
      engine.nextRefSeq = Math.max(engine.nextRefSeq, Number(refId.slice(4)) + 1)
    }
    engine.userMessageCount = Math.max(engine.userMessageCount, userCount)
    engine.userMessageCountKnown = engine.userMessageCountKnown || userCount > 0
  }

  /** Append all missing folded handles in one validated surface batch. */
  async syncFolds(session, engine, events) {
    const bySeq = new Map(events.map((event) => [Number(event.seq), event]))
    const inputs = []
    for (const seq of session.surface?.nodes ?? []) {
      const event = bySeq.get(Number(seq))
      if (event?.type !== 'tool/result') continue
      let msg
      try {
        msg = session.deriveEventMessage(event)
      } catch {
        continue
      }
      if (msg?.role !== 'tool' || typeof msg.toolCallId !== 'string') continue
      const handle = engine.foldedMap[msg.toolCallId]
      const refId = refIdFromHandle(handle)
      if (!refId || !engine.refs[refId]) continue
      try {
        if (!engine.store.readRef(refId).found) continue
      } catch {
        continue
      }
      if (!handle || textHandle(msg.content) === handle) continue
      inputs.push([
        'tool/result',
        { ...event.data, message: { ...msg, content: [{ type: 'text', text: handle }] } },
        {
          surfaceOp: { op: 'replace', startSeq: Number(seq), endSeq: Number(seq) },
          sourceEventSeqs: [Number(seq)],
        },
      ])
    }
    if (inputs.length === 0) return 0
    session.append(inputs)
    return inputs.length
  }

  async projection(session, engine, selection) {
    const events = await session.readEvents()
    let derived
    try {
      derived = session.deriveMessages()
    } catch {
      derived = surfaceEventsFromEvents(session, events)
        .map((event) => {
          try {
            return session.deriveEventMessage(event)
          } catch {
            return undefined
          }
        })
        .filter(Boolean)
    }
    const toolNames = new Map()
    // Correlate results even when their assistant call was shadowed out of the surface.
    for (const event of events) {
      if (event.type !== 'assistant/message') continue
      try {
        toVmemMessage(session.deriveEventMessage(event), toolNames)
      } catch {
        /* skip malformed history */
      }
    }
    const messages = derived
      .map((msg) => toVmemMessage(msg, toolNames, { includeReasoning: true }))
      .filter(Boolean)
    const header = session.requestHeader() ?? {}
    const route = selection ?? header.config ?? {}
    const requestContext = selection ? {} : (session.requestContext?.() ?? {})
    let modelInfo
    try {
      modelInfo = await this.ctx.llm?.resolveModelInfo?.(route.provider, route.model)
    } catch {
      /* the route may not be catalogued yet */
    }
    const toolTokens =
      header.tools === undefined ? 0 : estimateTextTokens(JSON.stringify(header.tools))
    let measuredTokens
    try {
      const measurement = await this.ctx.tokenMeter?.measure?.(session, header)
      const tokens = measurement?.baseline?.tokens
      if (Number.isFinite(tokens) && tokens >= 0) measuredTokens = tokens
    } catch {
      /* use the heuristic estimate when route measurement is unavailable */
    }
    let userCount = 0
    for (const event of events) if (isAppendUserEvent(event)) userCount += 1
    engine.userMessageCount = Math.max(engine.userMessageCount, userCount)
    engine.userMessageCountKnown = engine.userMessageCountKnown || userCount > 0
    const routeWindow = requestContext.contextWindow || modelInfo?.context?.contextWindow || 0
    const reservedTokens = route.maxTokens ?? modelInfo?.defaultMaxTokens ?? 0
    const usableRouteWindow =
      routeWindow > 0 ? Math.min(routeWindow, Math.max(8_192, routeWindow - reservedTokens)) : 0
    const contextWindow =
      engine.config.contextWindow > 0
        ? usableRouteWindow > 0
          ? Math.min(usableRouteWindow, engine.config.contextWindow)
          : engine.config.contextWindow
        : usableRouteWindow

    // DSH system messages are history, not a separate prompt header; count each one once.
    const runtimeInfo = {
      provider: route.provider ?? requestContext.provider,
      modelId: route.model ?? requestContext.model,
      baseUrl: route.baseUrl ?? route.baseURL,
      hasModelCost: true,
      contextWindow,
      charsPerToken: this.charsPerToken.get(session.id) ?? 4,
      toolTokens,
      measuredTokens,
      sessionUserMessageCount: Math.max(engine.userMessageCount, userCount),
      cachePriceRatio: engine.config.cachePriceRatio,
    }
    return { events, messages, runtimeInfo }
  }

  persist(engine) {
    try {
      const checkpoint = engine.exportCheckpoint()
      checkpoint.vmemRuntime = {
        charsPerToken: this.charsPerToken.get(engine.config.sessionId) ?? 4,
      }
      writeCheckpoint(engine.store, checkpoint)
    } catch (error) {
      this.warn(error, `dsh-vmem: checkpoint write failed for ${engine.config.sessionId}`)
    }
  }

  async project(session, selection) {
    const engine = await this.engineFor(session)
    const { events, messages, runtimeInfo } = await this.projection(session, engine, selection)
    const before = engine.exportCheckpoint()
    try {
      const result = engine.projectMessages(messages, runtimeInfo)
      await this.syncFolds(session, engine, events)
      if (result.didFlush) {
        this.flushPending.add(session.id)
        this.persist(engine)
      }
      return result
    } catch (error) {
      engine.restoreFromCheckpoints([before])
      throw error
    }
  }

  async recordToolResult(exec, result, decision) {
    const session = exec.agent?.session
    if (!session || decision?.kind !== 'accept' || Object.hasOwn(decision, 'value')) return decision
    const engine = await this.engineFor(session)
    const content = decision.content ?? result.content
    const wrapped = engine.recordAndWrapToolResult({
      toolCallId: exec.callId,
      toolName: exec.name,
      input: exec.arguments ?? {},
      content: toVmemContent(content),
      isError: result.isError === true,
      parentToolCallId: exec.parent ? (exec.rootCallId ?? exec.callId) : undefined,
    })
    if (wrapped.didWrapHsa && wrapped.wrappedContent) {
      return { ...decision, content: wrapped.wrappedContent }
    }
    return decision
  }

  async preStep(payload, next) {
    if (payload.signal?.aborted) return next()
    const session = payload.agent?.session
    if (!session) return next()
    // Folding is independent of compaction interception; the basic engine remains the summary fallback.

    try {
      await this.project(session, payload.modelSelection)
    } catch (error) {
      this.warn(error, 'dsh-vmem: pre-step projection failed; continuing')
    }
    return next()
  }

  async requestError(payload, next) {
    const { agent, failure, signal } = payload
    const session = agent?.session
    if (!session) return next()
    if (signal?.aborted || !['CONTEXT_LENGTH', 'CONTEXT_WINDOW_EXCEEDED'].includes(failure?.code))
      return next()
    const { compaction } = this.configFor(session)
    if (compaction.enabled === false || compaction.mode === 'delegate') return next()

    const retries = this.overflowRetries.get(session.id) ?? 0
    if (retries >= MAX_OVERFLOW_RETRIES) return next()
    let engine
    let before
    let retry = false
    try {
      engine = await this.engineFor(session)
      const { messages, runtimeInfo } = await this.projection(session, engine)
      before = engine.exportCheckpoint()
      const decision = engine.canEmergencyFold(messages, runtimeInfo)
      if (decision.canFold) {
        const result = engine.forceBatchFold(messages, runtimeInfo)
        if (result.didFlush) {
          this.flushPending.add(session.id)
          const appended = await this.syncFolds(session, engine, await session.readEvents())
          if (appended > 0) {
            this.persist(engine)
            retry = true
          }
          // Do not restore `before` when appended === 0: payloads may already be written.
        }
      }
    } catch (error) {
      if (engine && before) engine.restoreFromCheckpoints([before])
      this.warn(error, 'dsh-vmem: overflow fold failed; delegating')
    }
    if (retry && !signal?.aborted) {
      this.overflowRetries.set(session.id, retries + 1)
      return { kind: 'retry' }
    }

    return next()
  }

  async readRef(session, args) {
    const engine = await this.engineFor(session)
    const result = engine.pageInAndPin(args.refId, args.startLine, args.endLine)
    if (result.pinned) this.persist(engine)
    return result.text
  }

  async forceFold(session) {
    const engine = await this.engineFor(session)
    const { messages, runtimeInfo, events } = await this.projection(session, engine)
    const before = engine.exportCheckpoint()
    try {
      const result = engine.forceBatchFold(messages, runtimeInfo)
      await this.syncFolds(session, engine, events)
      if (result.didFlush) {
        this.flushPending.add(session.id)
        this.persist(engine)
      }
      return result
    } catch (error) {
      engine.restoreFromCheckpoints([before])
      throw error
    }
  }

  async status(session) {
    const engine = await this.engineFor(session)
    return engine.getStats()
  }

  meterFor(session, engine) {
    const existing = this.meters.get(session.id)
    if (existing?.session === session) return existing.meter
    const meter = new OwnCacheMeter({
      metricsPath: engine.store.metricsPath,
      safeRoot: engine.store.storageRoot,
    })
    this.meters.set(session.id, { session, meter })
    return meter
  }

  sessionEvent(session, event) {
    if (event?.type !== 'assistant/message') return
    this.overflowRetries.delete(session.id)
    try {
      const message = session.deriveEventMessage(event)
      const usage = message?.usage ?? event.data?.usage
      const inputTokens = usage?.inputTokens ?? usage?.input ?? usage?.promptTokens ?? 0
      const cacheReadTokens = usage?.cacheReadTokens ?? usage?.cacheRead ?? 0
      const cacheWriteTokens = usage?.cacheWriteTokens ?? usage?.cacheWrite ?? 0
      const actualInputTokens =
        Number(inputTokens) + Number(cacheReadTokens) + Number(cacheWriteTokens)
      const derived =
        typeof session.deriveMessages === 'function' ? session.deriveMessages() : [message]
      const messages = derived
        .map((item) => toVmemMessage(item, new Map(), { includeReasoning: true }))
        .filter(Boolean)
      const projectedChars = estimateMessagesTokens(messages, 4) * 4
      if (
        Number.isFinite(actualInputTokens) &&
        actualInputTokens >= 1_000 &&
        projectedChars >= 4_000
      ) {
        const sampleRatio = Math.max(2, Math.min(5.5, projectedChars / actualInputTokens))
        const previous = this.charsPerToken.get(session.id) ?? 4
        this.charsPerToken.set(session.id, previous * 0.4 + sampleRatio * 0.6)
      }
    } catch (error) {
      this.warn(error, `dsh-vmem: could not calibrate tokens for ${session.id}`)
    }
  }

  async request(payload, next) {
    if (payload.signal?.aborted) return next()
    const session = payload.agent?.session
    if (!session) return next()
    try {
      const engine = await this.engineFor(session)
      const header = session.requestHeader() ?? {}
      const messages = typeof session.deriveMessages === 'function' ? session.deriveMessages() : []
      const stats = engine.getStats()
      this.meterFor(session, engine).recordRequest(
        {
          ...header,
          ...(payload.config ?? {}),
          messages,
          tools: header.tools ?? [],
        },
        {
          didFlush: this.flushPending.delete(session.id),
          flushCount: stats.flushCount,
          faultCount: stats.faultCount,
          pinnedCount: stats.pinnedCount,
          foldedCount: stats.foldedCount,
        }
      )
    } catch (error) {
      this.warn(error, 'dsh-vmem: request metrics failed')
    }
    return next()
  }

  registerHooks() {
    this.ctx.on('agent/pre-step', (payload, next) => this.preStep(payload, next), { prepend: true })
    this.ctx.on('agent/request-error', (payload, next) => this.requestError(payload, next), {
      prepend: true,
    })
    this.ctx.on('agent/request', (payload, next) => this.request(payload, next), { prepend: true })
    this.ctx.on('session/event', (session, event) => this.sessionEvent(session, event))

    this.ctx.on('agent/status', ({ agent, status }) => {
      if (status === 'idle' && agent?.session) this.overflowRetries.delete(agent.session.id)
    })
    this.ctx.on('tools/post-execute', async (exec, result, next) => {
      const decision = await next()
      try {
        return await this.recordToolResult(exec, result, decision)
      } catch (error) {
        this.warn(error, 'dsh-vmem: tool-result recording failed')
        return decision
      }
    })
  }
}
