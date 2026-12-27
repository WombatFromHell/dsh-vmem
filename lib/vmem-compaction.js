// DSH adapter for pi-vmem's deterministic compaction summary. The core stays
// Pi-agnostic; this module only translates DSH messages/events and recall seqs.

import {
  buildDeterministicSummary,
  summaryBudgetChars,
} from '../src/vmem-core/compaction-summary.js'
import { extractArtifactInfo } from '../src/vmem-core/store.js'
import { alignSourceIndices, isCompileArtifactMessage } from './engine-util.js'
import { toVmemMessage } from './vmem-adapter.js'

const SUMMARY_OPEN = '<compacted-summary>'
const SUMMARY_CLOSE = '</compacted-summary>'

function textOf(message) {
  if (!message || typeof message !== 'object') return ''
  const content = Array.isArray(message.content) ? message.content : []
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('')
}

function previousSummary(events) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i]
    if (event?.type !== 'compaction/summary' || !Array.isArray(event.data?.summary)) continue
    const framed = textOf({ content: event.data.summary })
    const open = framed.indexOf(SUMMARY_OPEN)
    const close = framed.indexOf(SUMMARY_CLOSE)
    const inner =
      open >= 0
        ? framed.slice(open + SUMMARY_OPEN.length, close > open ? close : undefined)
        : close >= 0
          ? framed.slice(0, close)
          : framed
    if (inner.trim()) return inner.trim()
  }
  return undefined
}

function fileOperations(messages) {
  const fileOps = { edited: new Set(), written: new Set(), read: new Set() }
  for (const message of messages) {
    if (message?.role !== 'assistant' || !Array.isArray(message.content)) continue
    for (const block of message.content) {
      if (block?.type !== 'toolCall' || typeof block.name !== 'string') continue
      let info
      try {
        info = extractArtifactInfo(block.name, block.arguments ?? {})
      } catch {
        continue
      }
      if (!info.artifactKey?.startsWith('file:')) continue
      const file = info.artifactKey.slice('file:'.length)
      const tool = block.name.toLowerCase()
      if (tool === 'edit') fileOps.edited.add(file)
      else if (tool === 'write') fileOps.written.add(file)
      else fileOps.read.add(file)
    }
  }
  return fileOps
}

async function eventsFor(session) {
  if (typeof session?.readEvents === 'function') return await session.readEvents()
  return typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
}

/** Build a deterministic VMEM summary from BasicCompactionEngine's replay input. */
export async function buildVmemSummary(session, input, config = {}) {
  const events = await eventsFor(session)
  const toolNames = new Map()
  for (const event of events) {
    if (event?.type !== 'assistant/message') continue
    try {
      toVmemMessage(session.deriveEventMessage(event), toolNames)
    } catch {
      /* malformed history */
    }
  }

  const sourceIndices = alignSourceIndices(session, input.messages)
  const messages = []
  const recallRefs = []
  for (let i = 0; i < input.messages.length; i += 1) {
    const message = input.messages[i]
    if (
      isCompileArtifactMessage(message) ||
      message?.role === 'system' ||
      message?.role === 'developer'
    )
      continue
    const converted = toVmemMessage(message, toolNames, { includeReasoning: true })
    if (!converted) continue
    messages.push(converted)
    const seq = sourceIndices[i]
    if (Number.isInteger(seq) && seq > 0) recallRefs.push(seq)
  }

  const charsPerToken = config.charsPerToken > 0 ? config.charsPerToken : 4
  return buildDeterministicSummary({
    messagesToSummarize: messages,
    turnPrefixMessages: [],
    isSplitTurn: false,
    previousSummary: previousSummary(events),
    fileOps: fileOperations(messages),
    charsPerToken,
    skipCustomTypes: config.skipCustomTypes ?? [],
    maxChars: config.maxChars ?? summaryBudgetChars(messages.length, charsPerToken),
    recallRefs,
  })
}
