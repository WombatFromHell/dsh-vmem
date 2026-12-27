/**
 * Deterministic recall over the raw session JSONL. The session file is the
 * archive: folding rewrites only the projection, so this search covers folded,
 * unfolded and compaction-dropped content with no model calls (invariant 9)
 * and no history mutation (invariants 1-3).
 *
 * Design borrowed from pi-vcc's recall (MIT, credited in README): ranked OR
 * search, honest truncation, one action per call. Kept deliberately small —
 * no regex, paging, touched-mode or branch scope until measured demand.
 */
import { readFileSync, statSync } from 'node:fs'
import { sliceTextLines } from './store.js'
const MAX_HITS_DEFAULT = 10
const SNIPPET_RADIUS = 60
const SNIPPET_MAX = 240
const ARG_CLIP = 500
// Small per-process cache: the model typically searches then expands the same
// session. Keyed by file + skip set + leaf; mtime+size invalidation is behavioral,
// no timing assumptions. Absence is never cached.
const indexCache = new Map()
const CACHE_MAX_ENTRIES = 4
function loadRows(sessionFile, skip, leafId) {
  const leafKey = leafId === undefined ? 'last' : leafId === null ? 'none' : `id:${leafId}`
  const skipKey = [...skip].sort().join('\u0000')
  let stat
  try {
    stat = statSync(sessionFile)
  } catch {
    return null
  }
  if (!stat.isFile() || stat.size === 0) return null
  const cached = indexCache.get(sessionFile)
  if (
    cached &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size &&
    cached.skipKey === skipKey &&
    cached.leafKey === leafKey
  ) {
    return cached.rows
  }
  let text
  try {
    text = readFileSync(sessionFile, 'utf8')
  } catch {
    return null
  }
  const entries = new Map()
  let lastLeafId = null
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue // malformed or mid-write line: fail open
    }
    if (typeof entry?.id !== 'string') continue
    entries.set(entry.id, entry)
    lastLeafId = entry.id
  }
  const selectedLeafId =
    leafId === undefined ? lastLeafId : leafId && entries.has(leafId) ? leafId : null
  const rows = buildRows(entries, selectedLeafId, skip)
  if (indexCache.size >= CACHE_MAX_ENTRIES) {
    indexCache.delete(indexCache.keys().next().value)
  }
  indexCache.set(sessionFile, { mtimeMs: stat.mtimeMs, size: stat.size, skipKey, leafKey, rows })
  return rows
}
function buildRows(entries, leafId, skip) {
  // Walk leaf -> root via parentId, with a visited-set cycle guard; only the
  // leaf's ancestry is recallable (sibling branches are excluded).
  const pathIds = []
  const visited = new Set()
  let current = leafId
  while (current !== null && !visited.has(current)) {
    visited.add(current)
    pathIds.push(current)
    const entry = entries.get(current)
    if (!entry) break
    current = typeof entry.parentId === 'string' ? entry.parentId : null
  }
  pathIds.reverse()
  const rows = []
  for (const id of pathIds) {
    const row = rowFor(entries.get(id), skip)
    if (!row) continue
    row.n = rows.length + 1 // numbering is post-filter, root -> leaf
    rows.push(row)
  }
  return rows
}
function rowFor(entry, skip) {
  if (entry.type === 'message' && entry.message && typeof entry.message === 'object') {
    const message = entry.message
    if (typeof message.role !== 'string') return null
    const parts = []
    if (typeof message.toolName === 'string') parts.push(message.toolName)
    collectContent(message.content, parts)
    const text = parts.join('\n')
    return {
      n: 0,
      id: entry.id,
      role: message.role,
      toolName: typeof message.toolName === 'string' ? message.toolName : undefined,
      text,
      searchText: text.toLowerCase(),
    }
  }
  if (entry.type === 'custom_message' && typeof entry.customType === 'string') {
    if (skip.has(entry.customType)) return null
    const parts = []
    collectContent(entry.content, parts)
    const text = parts.join('\n')
    return {
      n: 0,
      id: entry.id,
      role: entry.customType,
      text,
      searchText: text.toLowerCase(),
    }
  }
  // Plain custom entries (vmem-journal, usage, labels, compaction, ...) are
  // never rows: already in context or internal bookkeeping.
  return null
}
function collectContent(content, out) {
  if (typeof content === 'string') {
    out.push(content)
    return
  }
  if (!Array.isArray(content)) return
  for (const block of content) {
    if (!block || typeof block !== 'object') continue
    const b = block
    if (b.type === 'text' && typeof b.text === 'string') {
      out.push(b.text)
    } else if (b.type === 'toolCall') {
      // Tool name + clipped args: enough to find a call, never the full payload.
      out.push(typeof b.name === 'string' ? b.name : 'toolCall')
      const args = typeof b.arguments === 'string' ? b.arguments : JSON.stringify(b.arguments ?? {})
      out.push(args.length > ARG_CLIP ? args.slice(0, ARG_CLIP) + '…' : args)
    }
    // thinking and image blocks are skipped: opaque payloads, not recallable text.
  }
}
export async function recallSearch(sessionFile, options) {
  const terms = [
    ...new Set(
      options.query
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0)
    ),
  ]
  if (terms.length === 0) {
    return {
      hits: [],
      totalHits: 0,
      hitsCapped: false,
      totalRows: 0,
      note: 'Empty query; provide search terms.',
    }
  }
  const rows = loadRows(sessionFile, new Set(options.skipCustomTypes ?? []), options.leafId)
  if (!rows) {
    return {
      hits: [],
      totalHits: 0,
      hitsCapped: false,
      totalRows: 0,
      note: `Session file not readable: ${sessionFile}`,
    }
  }
  const scored = []
  for (const row of rows) {
    let score = 0
    for (const term of terms) {
      if (row.searchText.includes(term)) score++
    }
    if (score > 0) scored.push({ row, score })
  }
  // Score desc, then recency (higher row number = newer) desc.
  scored.sort((a, b) => b.score - a.score || b.row.n - a.row.n)
  const maxHits = Math.max(1, Math.floor(options.maxHits ?? MAX_HITS_DEFAULT))
  const hits = scored.slice(0, maxHits).map(({ row, score }) => ({
    n: row.n,
    id: row.id,
    role: row.role,
    toolName: row.toolName,
    score,
    snippet: makeSnippet(row.text, terms),
  }))
  return {
    hits,
    totalHits: scored.length,
    hitsCapped: scored.length > maxHits,
    totalRows: rows.length,
  }
}
function makeSnippet(text, terms) {
  const collapsed = text.replace(/\s+/g, ' ')
  const lower = collapsed.toLowerCase()
  let at = -1
  for (const term of terms) {
    const found = lower.indexOf(term)
    if (found >= 0 && (at < 0 || found < at)) at = found
  }
  if (at < 0) at = 0
  let start = Math.max(0, at - SNIPPET_RADIUS)
  let end = Math.min(collapsed.length, start + SNIPPET_MAX)
  // Never split a surrogate pair at the window edges.
  if (start > 0 && isLowSurrogate(collapsed.charCodeAt(start))) start++
  if (end < collapsed.length && isHighSurrogate(collapsed.charCodeAt(end - 1))) end--
  const prefix = start > 0 ? '…' : ''
  const suffix = end < collapsed.length ? '…' : ''
  return prefix + collapsed.slice(start, end) + suffix
}
function isHighSurrogate(code) {
  return code >= 0xd800 && code <= 0xdbff
}
function isLowSurrogate(code) {
  return code >= 0xdc00 && code <= 0xdfff
}
export async function recallExpand(sessionFile, n, options = {}) {
  const rows = loadRows(sessionFile, new Set(options.skipCustomTypes ?? []), options.leafId)
  const totalRows = rows?.length ?? 0
  const row = rows?.[n - 1]
  if (!row) {
    return {
      found: false,
      n,
      text: rows
        ? `Row #${n} not found. This session has ${totalRows} recallable row(s); use vmem_recall query first.`
        : `Session file not readable: ${sessionFile}`,
      totalRows,
      totalLines: 0,
      startLine: 1,
      endLine: 0,
      truncated: false,
    }
  }
  const header = `#${row.n} ${row.role}${row.toolName ? ` ${row.toolName}` : ''} (${row.id})`
  const sliced = sliceTextLines(row.text, options.startLine, options.endLine, options.maxBytes)
  return {
    found: true,
    n: row.n,
    role: row.role,
    text: `${header}\n${sliced.text}`,
    totalRows,
    totalLines: sliced.totalLines,
    startLine: sliced.startLine,
    endLine: sliced.endLine,
    truncated: sliced.truncated ?? false,
  }
}
/** Return recall row numbers for raw entry IDs, preserving root-to-leaf order. */
export function recallRowNumbers(sessionFile, entryIds, options = {}) {
  const rows = loadRows(sessionFile, new Set(options.skipCustomTypes ?? []), options.leafId)
  if (!rows) return []
  const wanted = new Set(entryIds)
  return rows.filter((row) => wanted.has(row.id)).map((row) => row.n)
}
//# sourceMappingURL=recall.js.map
