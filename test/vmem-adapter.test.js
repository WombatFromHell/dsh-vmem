import test from 'node:test'
import assert from 'node:assert/strict'
import { toVmemMessage, toVmemContent } from '../lib/vmem-adapter.js'

test('VMEM adapter preserves tool correlation, errors, and non-text blocks', () => {
  const names = new Map()
  const assistant = toVmemMessage(
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"path":"a.txt"}' }],
    },
    names
  )
  assert.equal(assistant.content[0].type, 'toolCall')
  assert.equal(assistant.content[0].id, 'c1')
  assert.deepEqual(assistant.content[0].arguments, { path: 'a.txt' })
  const result = toVmemMessage(
    {
      role: 'tool',
      toolCallId: 'c1',
      isError: true,
      content: [
        { type: 'text', text: 'failed' },
        { type: 'image', attachment: { mime: 'image/png' } },
      ],
    },
    names
  )
  assert.equal(result.role, 'toolResult')
  assert.equal(result.toolCallId, 'c1')
  assert.equal(result.toolName, 'read')
  assert.equal(result.isError, true)
  assert.equal(result.content[1].type, 'image')
  assert.equal(toVmemContent([{ type: 'file', attachment: { data: 'secret' } }])[0].data, undefined)
})

test('VMEM adapter retains system messages for runtime token accounting', () => {
  const msg = toVmemMessage({ role: 'system', content: [{ type: 'text', text: 'rules' }] })
  assert.equal(msg.role, 'system')
  assert.equal(msg.content[0].text, 'rules')
})

test('VMEM adapter accepts object tool arguments from DSH events', () => {
  const msg = toVmemMessage({
    role: 'assistant',
    content: [{ type: 'tool-call', id: 'c2', name: 'edit', arguments: { path: 'src/a.ts' } }],
  })
  assert.deepEqual(msg.content[0].arguments, { path: 'src/a.ts' })
})
