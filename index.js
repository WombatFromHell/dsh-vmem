// dsh-vmem: deterministic, no-LLM conversation compaction for DeepSeek Harness.
//
// This file mounts one service row into the preset's `compaction` group:
// DshVmemCompactionEngine extends the BasicCompactionEngine and overrides
// `summarize()` — the subclass hook the basic backend reserves — with the
// deterministic VMEM summary pipeline ported from pi-vmem; legacy VCC preview remains (MIT; see README for
// attribution). All replay/durable-mutation machinery, thresholds, and
// shrink-gate checks stay untouched. The same row also registers the
// VMEM tools/commands plus legacy vcc_recall and /vcc commands, so one bundle provides
// compaction + recall together.
//
// Thresholds are not baked into YAML: defaults come from the host-level `dsh-vmem-tuning` entry
// (lib/tuning-plugin.js, addressable from cordis.patch.yml) and the buffer is re-derived per
// route from live adapter capacity in `applyRoutePolicy`.

import { BasicCompactionEngine } from '@deepseek-ai/dsh-compaction-basic'
import z from '@deepseek-ai/schemastery'
import { compileRanked } from './src/core/summarize.js'
import { toPiMessage } from './lib/dsh-adapter.js'
import {
  alignSourceIndices,
  previousSummaryText,
  isCompileArtifactMessage,
} from './lib/engine-util.js'
import { registerRecallTool } from './lib/recall-tool.js'
import { registerVccCommands } from './lib/commands.js'
import { DEFAULTS, engineConfig, routePolicy } from './lib/tuning.js'
import { VmemRuntime } from './lib/vmem-runtime.js'
import { buildVmemSummary } from './lib/vmem-compaction.js'
import { registerVmemTools } from './lib/vmem-tools.js'
import { registerVmemCommands } from './lib/vmem-commands.js'

const PROVIDER = 'dsh-vmem'
const MODEL = 'deterministic'

const modelPolicy = z.object({
  provider: z.string().required(),
  model: z.string().required(),
  thresholdRatio: z.number(),
  headroomTokens: z.number().step(1).min(0),
  retainRatio: z.number(),
  retainTokens: z.number().step(1).min(0),
  summarizationProvider: z.string(),
  summarizationModel: z.string(),
  maxTokens: z.number().step(1).min(1),
  compactionRetries: z.number().step(1).min(0),
  maxOverflowRetries: z.number().step(1).min(0),
})

/**
 * Deterministic VMEM compaction engine with legacy VCC preview.
 *
 * `summarize(input, agent, signal)` receives the exact contiguous surface run
 * the basic backend selected for compaction (buildSummarizationInput). The
 * summary is produced purely algorithmically — no LLM, no network — while the
 * maxTokens is informational; BasicCompactionEngine performs the shrink gate,
 * retry backoff, and region selection as-is.
 */
export default class DshVmemCompactionEngine extends BasicCompactionEngine {
  static inject = [...BasicCompactionEngine.inject, 'tools', 'commands', 'dsh-vmem-tuning']

  static Config = z.object({
    thresholdRatio: z.number(),
    headroomTokens: z.number().step(1).min(0),
    retainRatio: z.number(),
    retainTokens: z.number().step(1).min(0),
    summarizationProvider: z.string(),
    summarizationModel: z.string(),
    maxTokens: z.number().step(1).min(1),
    compactionRetries: z.number().step(1).min(0),
    maxOverflowRetries: z.number().step(1).min(0),
    modelPolicies: z.array(modelPolicy),
    auto: z.boolean(),
    // legacy vcc preview knobs are validated here but never passed to the basic
    // backend (its resolveConfig rejects unknown keys).
    vcc: z.object({}),
    vmem: z.object({}),
  })

  constructor(ctx, config = {}) {
    // Defaults come from the host-level `dsh-vmem-tuning` entry (patch-addressable by id); a row
    // that declares its own config wins over them. The `vcc` sub-object is never forwarded — the
    // basic backend's resolveConfig rejects unknown keys.
    const knobs = ctx.get('dsh-vmem-tuning')?.config ?? DEFAULTS
    super(ctx, engineConfig(config, knobs))

    this.vmem = new VmemRuntime(ctx, { ...(knobs.vmem ?? {}), ...(config.vmem ?? {}) })
    this.vmem.registerHooks()
    if (ctx.tools) {
      ctx.effect(() => registerVmemTools(ctx, this.vmem), 'dsh-vmem tools')
    }
    if (ctx.commands) {
      ctx.effect(() => registerVmemCommands(ctx, this.vmem), 'dsh-vmem commands')
    }
    if (ctx.tools) {
      ctx.effect(() => registerRecallTool(ctx), 'dsh-vmem recall tool')
    }
    if (ctx.commands) {
      ctx.effect(() => registerVccCommands(ctx), 'dsh-vmem commands')
    }
  }

  /**
   * Refresh the route about to be compacted with a buffer sized for its own capacity, before the
   * base reads `this.config`. An absolute headroom is wrong across routes: the stock 65536 puts
   * the trigger near a fifth of a 128k window and rejects any window under ~114k once the output
   * reservation is 32k.
   *
   * `config` is a field on the base, re-read on every compaction (`compactPressure`,
   * `compactIfNeeded`, `summarize`) — not a promised hook, which is why the numbers go through
   * compaction-basic's own policy math in lib/tuning.js and test/tuning.test.js asserts the
   * installed engine accepts them and produces the expected trigger.
   * @param header - request envelope being priced.
   * @param signal - cancellation signal forwarded to model resolution.
   */
  async applyRoutePolicy(header, signal) {
    const target = header?.config
    if (target?.provider === undefined || target?.model === undefined) return
    let info
    try {
      info = await this.ctx.llm.resolveModelInfo(target.provider, target.model, signal)
    } catch {
      return // an unroutable target is reported by the base, which resolves it again
    }
    const window = info?.context?.contextWindow
    if (!Number.isInteger(window)) return
    const reserved = header.config.maxTokens ?? info.defaultMaxTokens ?? 0
    const policy = routePolicy(
      target.provider,
      target.model,
      window,
      reserved,
      this.config.thresholdRatio
    )
    const others = this.config.modelPolicies.filter(
      (p) => p.provider !== target.provider || p.model !== target.model
    )
    this.config = Object.freeze({
      ...this.config,
      modelPolicies: Object.freeze([...others, policy]),
    })
  }

  async compactIfNeeded(agent, trigger, signal) {
    await this.applyRoutePolicy(agent.session.requestHeader(), signal)
    return super.compactIfNeeded(agent, trigger, signal)
  }

  /** Also covers the model-switch check, which prices a *proposed* header. */
  async compactPressure(agent, header, signal, requireBelowThreshold) {
    await this.applyRoutePolicy(header, signal)
    return super.compactPressure(agent, header, signal, requireBelowThreshold)
  }

  /** The subclass customization hook of BasicCompactionEngine. */
  async summarize(input, agent, signal) {
    signal?.throwIfAborted?.()
    const session = agent?.session
    if (!session) {
      throw new Error('dsh-vmem: no session available for compaction')
    }
    const config = this.vmem.configFor(session)
    const compaction = config.compaction
    if (compaction?.enabled === false || compaction?.mode === 'delegate') {
      return super.summarize(input, agent, signal)
    }
    const text = await buildVmemSummary(session, input, config)
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new Error('dsh-vmem: deterministic compilation produced no summary content')
    }
    const summary = [{ type: 'text', text }]
    return {
      summary,
      rawOutput: summary,
      provider: PROVIDER,
      model: MODEL,
      maxTokens: text.length, // informational; the shrink gate re-checks anyway
    }
  }

  /** @internal exposed for /vcc preview: compile the whole live surface. */
  compileSurface(session) {
    const messages = []
    const nodes = session?.surface?.nodes ?? []
    for (const seq of nodes) {
      const event = session.eventAt(seq)
      if (!event) continue
      const msg = session.deriveEventMessage(event)
      if (msg) messages.push(msg)
    }
    const sourceIndices = alignSourceIndices(session, messages)
    const pairs = []
    for (let i = 0; i < messages.length; i++) {
      // Same artifact filter as summarize(): keep checkpoint/context frames
      // out of the /vcc preview compile too.
      if (isCompileArtifactMessage(messages[i])) continue
      const pi = toPiMessage(messages[i], new Map(), { includeReasoning: false })
      if (pi) pairs.push({ pi, seq: sourceIndices[i] })
    }
    return compileRanked({
      messages: pairs.map((p) => p.pi),
      sourceIndices: pairs.map((p) => p.seq),
      previousSummary: previousSummaryText(session),
    })
  }
}
