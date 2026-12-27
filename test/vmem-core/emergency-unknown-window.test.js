import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import path from 'node:path'
import { VirtualContextEngine } from '../../src/vmem-core/engine.js'

test('emergency fold does not thrash when the context window is unknown', (t) => {
  const root = mkdtempSync(path.join(process.cwd(), '.vmem-test-emergency-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const engine = new VirtualContextEngine({
    sessionId: 'unknown-window',
    storageRoot: root,
    hotWindowTurns: 0,
    minBatchTokens: 10_000,
  })
  const text = 'x'.repeat(1000)
  const messages = [
    { role: 'user', content: [{ type: 'text', text: 'task' }] },
    { role: 'assistant', content: [{ type: 'toolCall', id: 'c1', name: 'read', arguments: {} }] },
    { role: 'toolResult', toolCallId: 'c1', toolName: 'read', content: [{ type: 'text', text }] },
    { role: 'assistant', content: [{ type: 'text', text: 'done' }] },
  ]
  engine.recordAndWrapToolResult({
    toolCallId: 'c1',
    toolName: 'read',
    input: {},
    content: [{ type: 'text', text }],
  })
  assert.equal(
    engine.canEmergencyFold(messages, { contextWindow: 0, minBatchTokens: 10_000 }).canFold,
    false
  )
})

test('measured route tokens override the heuristic context total', (t) => {
  const root = mkdtempSync(path.join(process.cwd(), '.vmem-test-measured-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const engine = new VirtualContextEngine({ sessionId: 'measured', storageRoot: root })
  const result = engine.projectMessages(
    [{ role: 'user', content: [{ type: 'text', text: 'task' }] }],
    { contextWindow: 1000, measuredTokens: 950 }
  )
  assert.equal(result.gateDecision.totalTokens, 950)
})
