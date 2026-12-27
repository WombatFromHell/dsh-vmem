import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { VirtualContextStore } from '../src/vmem-core/store.js'
import { readCheckpoint, writeCheckpoint } from '../lib/vmem-state.js'

test('VMEM checkpoint sidecar round-trips through the safe store', (t) => {
  const root = mkdtempSync(path.join(process.cwd(), '.vmem-test-state-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new VirtualContextStore(root, 'session-1')
  const checkpoint = { version: 1, sessionId: 'session-1', foldedMap: { c1: 'handle' } }
  writeCheckpoint(store, checkpoint)
  assert.deepEqual(readCheckpoint(store), checkpoint)
  writeFileSync(path.join(store.sessionDir, 'checkpoint.json'), '{bad json')
  assert.throws(() => readCheckpoint(store), SyntaxError)
})
