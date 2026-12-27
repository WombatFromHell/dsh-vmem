// VMEM recall over DSH's supported async event API. The ranking/pagination
// algorithm is shared with vcc_recall; expansion adds line ranges and a
// per-entry UTF-8 byte cap so a large archived payload cannot be dumped whole.

import { runRecall } from './recall-core.js'
import { filterMessagesByIndices, recallSource } from './session-source.js'
import { normalizeRecallScope } from '../src/core/recall-scope.js'
import { parseDrillDown } from './drill-down-dsh.js'
import { sliceTextLines } from '../src/vmem-core/store.js'

const DEFAULT_MAX_BYTES = 32_768

function expandWithRanges(session, args, source) {
  const scope = normalizeRecallScope(args.scope)
  const requested = [...new Set((Array.isArray(args.expand) ? args.expand : []).map(Number))]
  const all = source.collectMessages(scope, { full: true })
  const allowed = scope === 'lineage' ? new Set((session.surface?.nodes ?? []).map(Number)) : null
  const filtered = filterMessagesByIndices(all, allowed)
  const available = new Set(filtered.indices)
  const invalid = requested.filter((index) => !Number.isInteger(index) || !available.has(index))
  if (invalid.length > 0) {
    return `Cannot expand indices outside ${scope === 'all' ? 'session history' : 'active lineage'}: ${invalid.join(', ')}`
  }
  const byIndex = new Map(filtered.rendered.map((entry) => [entry.index, entry]))
  const maxBytes = args.maxBytes === undefined ? DEFAULT_MAX_BYTES : Number(args.maxBytes)
  const cap = Number.isFinite(maxBytes) && maxBytes >= 0 ? Math.floor(maxBytes) : DEFAULT_MAX_BYTES
  const output = []
  for (const index of requested) {
    const entry = byIndex.get(index)
    const sliced = sliceTextLines(entry.summary, args.startLine, args.endLine, cap)
    let text = `#${index} [${entry.role}]\n${sliced.text}`
    if (sliced.truncated) {
      const next =
        sliced.nextStartLine === undefined
          ? `on line ${sliced.endLine} of ${sliced.totalLines}`
          : `Call vmem_recall(expand:[${index}], startLine=${sliced.nextStartLine}) for the remaining lines`
      text += `\n[... truncated at ${cap} bytes | ${next}]`
    }
    output.push(text)
  }
  return (scope === 'all' ? 'Scope: all\n\n' : '') + output.join('\n\n')
}

/** Async entry point used by vmem_recall and /vmem-recall. */
export async function runVmemRecall(session, args = {}) {
  const events = await session.readEvents()
  const source = recallSource(session, events)
  const query = typeof args.query === 'string' ? args.query.trim() : ''
  if (Array.isArray(args.expand) && args.expand.length > 0 && !parseDrillDown(query)) {
    return expandWithRanges(session, args, source)
  }
  return runRecall(session, args, source)
}
