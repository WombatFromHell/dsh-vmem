import test from 'node:test'
import assert from 'node:assert/strict'
import { buildVmemSummary } from '../lib/vmem-compaction.js'

function fixture() {
  const messages = [
    { role: 'system', content: [{ type: 'text', text: 'system noise' }] },
    { role: 'user', content: [{ type: 'text', text: 'fix the compaction deadlock' }] },
    {
      role: 'assistant',
      content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: { path: 'src/a.ts' } }],
    },
    {
      role: 'tool',
      toolCallId: 'c1',
      content: [
        {
          type: 'text',
          text: '[Paged out #obs_042 | read | 2 lines | Call read_ref("obs_042") if needed]',
        },
      ],
    },
  ]
  const events = messages.map((message, index) => ({
    seq: index + 1,
    type:
      message.role === 'tool'
        ? 'tool/result'
        : message.role === 'assistant'
          ? 'assistant/message'
          : message.role === 'user'
            ? 'user/message'
            : 'system/message',
    data: { message },
  }))
  const session = {
    surface: { nodes: events.map((event) => event.seq) },
    eventAt(seq) {
      return events.find((event) => event.seq === seq)
    },
    deriveEventMessage(event) {
      return event.data.message
    },
    async readEvents() {
      return events
    },
  }
  return { session, messages, events }
}

test('DSH VMEM summary converts messages and preserves recall links', async () => {
  const { session, messages } = fixture()
  const text = await buildVmemSummary(session, { messages })
  assert.match(text, /^## Task\nfix the compaction deadlock/m)
  assert.match(text, /src\/a\.ts/)
  assert.match(text, /obs_042/)
  assert.match(text, /read_ref\("obs_042"\)/)
  assert.match(text, /vmem_recall\(\{ expand: \[\d+\] \}\)/)
  assert.ok(!text.includes('system noise'))
})

test('DSH VMEM summary merges the previous framed summary into sections', async () => {
  const { session, events } = fixture()
  events.push({
    seq: events.length + 1,
    type: 'compaction/summary',
    data: {
      summary: [
        {
          type: 'text',
          text: [
            '<compacted-summary>',
            '## Task',
            'old task',
            '## Files Modified / Examined',
            '- read: src/legacy.ts',
            '## Recall',
            '- #3: vmem_recall({ expand: [3] })',
            '</compacted-summary>',
          ].join('\n'),
        },
      ],
    },
  })
  const text = await buildVmemSummary(session, { messages: [] })
  assert.match(text, /^## Task\nold task$/m)
  assert.match(text, /src\/legacy\.ts/)
  assert.match(text, /^- #3:/m)
  assert.equal((text.match(/^## Carried Forward$/gm) ?? []).length, 1)
  assert.match(text, /## Carried Forward\n- \(merged into sections above\)/)
  assert.ok(!text.includes('<compacted-summary>'))
})

test('DSH VMEM summary is deterministic and has no model dependency', async () => {
  const { session, messages } = fixture()
  const first = await buildVmemSummary(session, { messages })
  const second = await buildVmemSummary(session, { messages })
  assert.equal(first, second)
})
