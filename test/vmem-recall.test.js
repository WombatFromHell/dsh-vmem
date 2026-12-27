import test from 'node:test'
import assert from 'node:assert/strict'
import { runVmemRecall } from '../lib/vmem-recall.js'
import { runRecallDsh } from '../lib/recall-core.js'

function fixture() {
  const events = [
    {
      seq: 1,
      type: 'user/message',
      data: { message: { role: 'user', content: [{ type: 'text', text: 'active needle' }] } },
    },
    {
      seq: 2,
      type: 'assistant/message',
      data: {
        message: {
          role: 'assistant',
          content: [{ type: 'tool-call', id: 'c1', name: 'read', arguments: '{"path":"a.txt"}' }],
        },
      },
    },
    {
      seq: 3,
      type: 'tool/result',
      data: {
        message: {
          role: 'tool',
          toolCallId: 'c1',
          content: [{ type: 'text', text: 'one\ntwo\nthree\nfour' }],
        },
      },
    },
    {
      seq: 4,
      type: 'user/message',
      data: { message: { role: 'user', content: [{ type: 'text', text: 'shadowed needle' }] } },
      surfaceOp: { op: 'replace', startSeq: 4, endSeq: 4 },
    },
  ]
  return {
    id: 's',
    surface: { nodes: [1, 2, 3] },
    async readEvents() {
      return events
    },
    deriveEventMessage(event) {
      return event.data.message
    },
  }
}

test('VMEM recall uses active lineage by default and full log on request', async () => {
  const session = fixture()
  assert.match(await runVmemRecall(session, { query: 'needle' }), /active needle/)
  assert.doesNotMatch(await runVmemRecall(session, { query: 'needle' }), /shadowed needle/)
  assert.match(await runVmemRecall(session, { query: 'needle', scope: 'all' }), /shadowed needle/)
})

test('VCC recall uses the async DSH event source and active lineage', async () => {
  const session = fixture()
  const output = await runRecallDsh(session, { query: 'needle' })
  assert.match(output, /active needle/)
  assert.doesNotMatch(output, /shadowed needle/)
  assert.match(await runRecallDsh(session, { query: 'needle', scope: 'all' }), /shadowed needle/)
})

test('VMEM recall expand honors ranges, byte caps, and invalid indices', async () => {
  const session = fixture()
  const ranged = await runVmemRecall(session, { expand: [3], startLine: 2, endLine: 3 })
  assert.match(ranged, /two\nthree/)
  assert.doesNotMatch(ranged, /one\nfour/)
  const capped = await runVmemRecall(session, { expand: [3], maxBytes: 8 })
  assert.match(capped, /truncated/)
  assert.match(capped, /startLine=/)
  assert.match(await runVmemRecall(session, { expand: [99] }), /Cannot expand/)
})
