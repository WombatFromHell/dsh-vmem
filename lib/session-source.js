// dsh-vcc: session-backed message source — the DSH replacement for pi-vcc's
// load-messages / global-indices / lineage modules.
//
// DSH sessions number events by seq and project them through
// `session.deriveEventMessage`. The global index used by recall is therefore
// the EVENT SEQ: stable across compaction and shared with summary references.

import { renderMessage } from '../src/core/render-entries.js'
import { toPiMessage } from './dsh-adapter.js'

export const SURFACE_EVENT_TYPES = new Set([
  'user/message',
  'assistant/message',
  'tool/result',
  'system/message',
  'developer/message',
])

/** Sub-dispatches made inside run_code. Only the terminal event is indexed. */
const DISPATCH_EVENT_TYPES = new Set(['tool/ptc-dispatch'])

function dispatchCall(event) {
  const data = event?.data
  if (!data || typeof data.name !== 'string') return null
  const args = data.arguments
  return {
    type: 'toolCall',
    name: data.name,
    arguments: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
  }
}

/** Events of the live surface in surface order. */
export function surfaceEvents(session) {
  const events = []
  const nodes = session?.surface?.nodes
  if (!Array.isArray(nodes)) return events
  for (const seq of nodes) {
    const event = session.eventAt(seq)
    if (event) events.push(event)
  }
  return events
}

/** Raw log events in seq order (surface and shadowed), from a snapshot. */
export function snapshotEvents(session) {
  return typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
}

/** Select surface events from an already-read event array (no eventAt calls). */
export function surfaceEventsFromEvents(session, events) {
  const bySeq = new Map(events.map((event) => [Number(event.seq), event]))
  const nodes = session?.surface?.nodes
  if (!Array.isArray(nodes)) return []
  return nodes.map((seq) => bySeq.get(Number(seq))).filter(Boolean)
}

/**
 * Collect messages from an event array. This pure core is shared by the
 * legacy synchronous VCC source and the async VMEM source.
 */
export function messagesFromEvents(events, session, opts = {}) {
  const toolNames = new Map()
  const rawMessages = []
  const indices = []
  const rendered = []
  const byIndex = new Map()

  const pushMessage = (pi, seq) => {
    rawMessages.push(pi)
    indices.push(seq)
    byIndex.set(seq, pi)
    rendered.push(renderMessage(pi, seq, Boolean(opts.full)))
  }

  for (const event of events) {
    if (!event || !Number.isInteger(Number(event.seq))) continue
    const seq = Number(event.seq)
    if (DISPATCH_EVENT_TYPES.has(event.type)) {
      const call = dispatchCall(event)
      if (call) pushMessage({ role: 'assistant', content: [call] }, seq)
      continue
    }
    if (!SURFACE_EVENT_TYPES.has(event.type)) continue
    let msg
    try {
      msg = session.deriveEventMessage(event)
    } catch {
      msg = undefined
    }
    if (!msg) continue
    const pi = toPiMessage(msg, toolNames, { includeReasoning: true })
    if (!pi) continue
    pushMessage(pi, seq)
  }

  return { rawMessages, indices, rendered, byIndex }
}

/** Collect messages of a scope as pi-shape raw messages plus rendered entries. */
export function collectMessages(session, scope = 'lineage', opts = {}) {
  const events = scope === 'all' ? snapshotEvents(session) : surfaceEvents(session)
  return messagesFromEvents(events, session, opts)
}

/** Async source for new production callers: readEvents is the supported API. */
export async function collectMessagesAsync(session, scope = 'lineage', opts = {}) {
  const events = await session.readEvents()
  const selected = scope === 'all' ? events : surfaceEventsFromEvents(session, events)
  return messagesFromEvents(selected, session, opts)
}

/** Messages restricted to an allowed index set (lineage expand enforcement). */
export function collectMessagesIn(session, scope, allowedIndices, opts) {
  const all = collectMessages(session, scope, opts)
  const allow = allowedIndices ?? null
  if (!allow) return all
  return {
    rawMessages: all.rawMessages.filter((_, i) => allow.has(all.indices[i])),
    indices: all.indices.filter((i) => allow.has(i)),
    rendered: all.rendered.filter((e) => allow.has(e.index)),
    byIndex: new Map([...all.byIndex].filter(([i]) => allow.has(i))),
  }
}

/** Filter an already-collected result without reading the session again. */
export function filterMessagesByIndices(all, allowedIndices) {
  const allow = allowedIndices ?? null
  if (!allow) return all
  return {
    rawMessages: all.rawMessages.filter((_, i) => allow.has(all.indices[i])),
    indices: all.indices.filter((i) => allow.has(i)),
    rendered: all.rendered.filter((e) => allow.has(e.index)),
    byIndex: new Map([...all.byIndex].filter(([i]) => allow.has(i))),
  }
}

/** Shared async-event source for both VCC and VMEM recall. */
export function recallSource(session, events) {
  const collect = (scope = 'lineage', opts = {}) => {
    const selected = scope === 'all' ? events : surfaceEventsFromEvents(session, events)
    return messagesFromEvents(selected, session, opts)
  }
  return {
    lineageIndices: () => new Set((session.surface?.nodes ?? []).map(Number)),
    collectMessages: collect,
    collectMessagesIn: (scope, allowed, opts) =>
      filterMessagesByIndices(collect(scope, opts), allowed),
  }
}
