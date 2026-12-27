// DSH message -> the Pi-agnostic message shape consumed by src/vmem-core.
// Keep this conversion separate from dsh-vcc's compile adapter: VMEM needs
// toolCallId/isError and non-text blocks so it can protect results from folding.

import { parseToolArgs } from './dsh-adapter.js'

function textBlock(block) {
  return block?.type === 'text' && typeof block.text === 'string'
    ? { type: 'text', text: block.text }
    : undefined
}

function contentBlocks(content, { includeReasoning = true, images = false } = {}) {
  if (typeof content === 'string')
    return content.length > 0 ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  const out = []
  for (const block of content) {
    const text = textBlock(block)
    if (text) out.push(text)
    else if (includeReasoning && block?.type === 'reasoning' && typeof block.text === 'string') {
      out.push({ type: 'text', text: block.text })
    } else if (images && block?.type === 'image') {
      const mime = block.attachment?.mime ?? block.attachment?.mimeType
      out.push({ type: 'image', data: '', mimeType: typeof mime === 'string' ? mime : 'image' })
    } else if (block && typeof block === 'object') {
      // Preserve the block kind, but never copy attachment payloads into memory.
      out.push({ type: block.type ?? 'unknown' })
    }
  }
  return out
}

/** Convert one derived DSH message. The shared map correlates tool results by call id. */
export function toVmemMessage(msg, toolNames = new Map(), opts = {}) {
  if (!msg || typeof msg !== 'object') return null
  const role = msg.role
  if (role === 'system' || role === 'developer' || role === 'user') {
    const content = contentBlocks(msg.content, { ...opts, images: role === 'user' })
    if (content.length === 0) return null
    return {
      role,
      content,
      ...(msg.source ? { source: msg.source } : {}),
      ...(msg.customType ? { customType: msg.customType } : {}),
    }
  }
  if (role === 'assistant') {
    if (!Array.isArray(msg.content) && typeof msg.content !== 'string') return null
    const content = []
    for (const block of contentBlocks(msg.content, opts)) {
      if (block.type !== 'unknown' && block.type !== 'tool-call') content.push(block)
    }
    if (Array.isArray(msg.content)) {
      for (const block of msg.content) {
        if (block?.type !== 'tool-call') continue
        const call = {
          type: 'toolCall',
          name: typeof block.name === 'string' ? block.name : 'tool',
          arguments: parseToolArgs(block.arguments),
        }
        if (typeof block.id === 'string' && block.id.length > 0) {
          call.id = block.id
          if (!toolNames.has(block.id)) toolNames.set(block.id, call.name)
        }
        content.push(call)
      }
    }
    if (content.length === 0) return null
    return { role, content, ...(msg.customType ? { customType: msg.customType } : {}) }
  }
  if (role === 'tool') {
    const toolCallId = typeof msg.toolCallId === 'string' ? msg.toolCallId : undefined
    const toolName =
      toolCallId && toolNames.has(toolCallId)
        ? toolNames.get(toolCallId)
        : typeof msg.toolName === 'string'
          ? msg.toolName
          : 'tool'
    return {
      role: 'toolResult',
      ...(toolCallId ? { toolCallId } : {}),
      toolName,
      content: contentBlocks(msg.content, { ...opts, images: true }),
      isError: msg.isError === true,
      ...(msg.nestedCalls ? { nestedCalls: msg.nestedCalls } : {}),
    }
  }
  return null
}

/** Convert a tool result's DSH content blocks for recordAndWrapToolResult. */
export function toVmemContent(content) {
  return contentBlocks(content, { images: true })
}
