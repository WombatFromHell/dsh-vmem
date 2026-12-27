// Pure recall algorithm shared by vcc_recall, vmem_recall, and slash commands.
// No Cordis imports: DSH event sources can be supplied by async callers.

import { searchEntriesDetailed, getTouchedFiles } from '../src/core/search-entries.js'
import { formatRecallOutput, formatTouchedOutput } from '../src/core/format-recall.js'
import { normalizeRecallScope, normalizeRecallMode } from '../src/core/recall-scope.js'
import { parseDrillDown, expandEntry } from './drill-down-dsh.js'
import {
  collectMessages,
  collectMessagesIn,
  recallSource,
  surfaceEvents,
} from './session-source.js'

const DEFAULT_RECENT = 25
const PAGE_SIZE = 5

function lineageIndices(session) {
  const set = new Set()
  for (const event of surfaceEvents(session)) {
    if (event && Number.isInteger(event.seq)) set.add(event.seq)
  }
  return set
}

export const invalidExpandIndices = (requested, available) =>
  requested.filter((i) => !Number.isInteger(i) || !available.has(i))

export function runRecall(session, args, source) {
  const scope = normalizeRecallScope(args.scope)
  const collect =
    source?.collectMessages ?? ((scope, opts) => collectMessages(session, scope, opts))
  const collectIn =
    source?.collectMessagesIn ??
    ((scope, allowed, opts) => collectMessagesIn(session, scope, allowed, opts))
  const lineage = source?.lineageIndices ?? (() => lineageIndices(session))
  const allowed = scope === 'lineage' ? lineage() : null

  const q = typeof args.query === 'string' ? args.query.trim() : ''
  if (q && parseDrillDown(q)) {
    const parsed = parseDrillDown(q)
    if (allowed) {
      const { indices } = collectIn(scope, allowed)
      if (!indices.includes(parsed.index)) {
        return `Cannot expand indices outside active lineage: ${parsed.index}. Use scope:'all' to reach other branches.`
      }
    }
    const { byIndex } = collect(scope)
    return expandEntry(
      byIndex,
      parsed.index,
      parsed.pathPattern,
      parsed.full,
      parsed.offset,
      parsed.limit
    )
  }

  if (normalizeRecallMode(args.mode) === 'touched') {
    const { rawMessages, rendered } = collect('all')
    return formatTouchedOutput(getTouchedFiles(rawMessages, rendered), args.page)
  }

  const expandSet = new Set(Array.isArray(args.expand) ? args.expand.map((n) => Number(n)) : [])
  if (expandSet.size > 0) {
    const { indices, rendered: fullRendered } = collect(scope, { full: true })
    const requested = [...expandSet]
    const invalid = invalidExpandIndices(requested, new Set(indices))
    if (invalid.length > 0) {
      return `Cannot expand indices outside ${scope === 'all' ? 'session history' : 'active lineage'}: ${invalid.join(', ')}`
    }
    const byRendered = new Map(fullRendered.map((r) => [r.index, r]))
    const full = requested.map((i) => byRendered.get(i)).filter(Boolean)
    return (scope === 'all' ? 'Scope: all\n\n' : '') + formatRecallOutput(full, undefined)
  }

  const { rawMessages, rendered } = collectIn(scope, allowed)
  if (q) {
    const { hits, totalBeforeCap, truncated } = searchEntriesDetailed(rendered, rawMessages, q)
    const page = Math.max(1, Number(args.page) || 1)
    const totalPages = Math.ceil(hits.length / PAGE_SIZE)
    const scopeSuffix = scope === 'all' ? ' (scope: all)' : ''
    const truncationNote = truncated
      ? ` — showing ${hits.length} of ${totalBeforeCap} matches, refine your query for more precise results`
      : ''
    if (hits.length > 0 && page > totalPages) {
      const guidance = truncated
        ? `Use a page between 1 and ${totalPages}.`
        : `Use a page between 1 and ${totalPages}, or refine your query.`
      return `Page ${page} is outside the available range 1-${totalPages} (${hits.length} matches${scopeSuffix}${truncationNote}). ${guidance}`
    }
    const start = (page - 1) * PAGE_SIZE
    const pageResults = hits.slice(start, start + PAGE_SIZE)
    const header =
      totalPages > 1
        ? `Page ${page}/${totalPages} (${hits.length} total matches${scopeSuffix}${truncationNote})`
        : `${hits.length} matches${scopeSuffix}${truncationNote}`
    const footer =
      page < totalPages
        ? `\n--- Use page:${page + 1}${scope === 'all' ? " with scope:'all'" : ''} for more results ---`
        : ''
    return formatRecallOutput(pageResults, q, header) + footer
  }

  return (
    (scope === 'all' ? 'Scope: all\n\n' : '') +
    formatRecallOutput(rendered.slice(-DEFAULT_RECENT), undefined)
  )
}

/** Read DSH events through the supported async API before running recall. */
export async function runRecallDsh(session, args = {}) {
  const events = await session.readEvents()
  return runRecall(session, args, recallSource(session, events))
}
