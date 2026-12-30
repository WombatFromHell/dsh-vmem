const SCORES = { error: 100, edit: 80, command: 60, test: 70, note: 20 }
const EDIT_TOOLS = new Set(['write', 'edit', 'multiedit', 'apply_patch', 'notebook_edit'])
const TEST_TOOLS = new Set(['test', 'vitest', 'jest'])
const argsOf = (block) => {
  const args = block.arguments ?? block.input
  return args && typeof args === 'object' && !Array.isArray(args) ? args : {}
}
const textOfContent = (content) => {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((b) => {
      if (typeof b === 'string') return b
      const t = b?.text
      return typeof t === 'string' ? t : ''
    })
    .filter((t) => t.length > 0)
    .join('\n')
}
/** Pull the signal-bearing blocks out of a summarized range, in range order. */
export function extractBlocks(messages) {
  const blocks = []
  messages.forEach((message, index) => {
    const content = message.content
    if (message.role === 'toolResult') {
      const text = textOfContent(content).trim()
      if (message.isError && text) {
        blocks.push({ kind: 'error', text, score: SCORES.error, index })
      }
      return
    }
    if (message.role !== 'assistant' || !Array.isArray(content)) return
    for (const part of content) {
      if (!part || typeof part !== 'object') continue
      const block = part
      if (block.type !== 'toolCall') continue
      const name = typeof block.name === 'string' ? block.name : ''
      const args = argsOf(block)
      const command = typeof args.command === 'string' ? args.command : ''
      const path = typeof args.path === 'string' ? args.path : ''
      const kind = EDIT_TOOLS.has(name)
        ? 'edit'
        : TEST_TOOLS.has(name)
          ? 'test'
          : command || name === 'bash'
            ? 'command'
            : 'note'
      const text = (command || path || name).trim()
      if (text) blocks.push({ kind, text, score: SCORES[kind], index })
    }
  })
  return blocks
}
/**
 * Greedy selection: highest score first, earliest position on ties, each block
 * charged against the budget. Deterministic by construction — no clock, no
 * randomness, no Set iteration order.
 */
export function selectBlocks(blocks, budgetChars) {
  const ordered = [...blocks].sort((a, b) => b.score - a.score || a.index - b.index)
  const chosen = []
  const seen = new Set()
  let used = 0
  for (const block of ordered) {
    // pi-vcc deduplicates repeated commands/tool calls by normalized content;
    // otherwise polling commands fill the anchor budget with copies of one line.
    const key = `${block.kind}:${block.text.replace(/\s+/g, ' ').trim()}`
    if (seen.has(key)) continue
    const cost = block.text.length + 4
    if (used + cost > budgetChars) continue
    seen.add(key)
    used += cost
    chosen.push(block)
  }
  return chosen.sort((a, b) => a.index - b.index)
}
//# sourceMappingURL=rank.js.map
