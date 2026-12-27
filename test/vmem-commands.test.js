import assert from 'node:assert/strict'
import test from 'node:test'
import { registerVccCommands } from '../lib/commands.js'
import { registerVmemCommands } from '../lib/vmem-commands.js'

function commandRegistry() {
  const definitions = []
  const ctx = {
    commands: {
      register(definition) {
        definitions.push(definition)
      },
    },
  }
  return { ctx, definitions }
}

test('VMEM commands register and handle status, forced fold, and usage errors', async () => {
  const { ctx, definitions } = commandRegistry()
  const runtime = {
    async status() {
      return { flushCount: 1, foldedCount: 2 }
    },
    async forceFold() {
      return { foldedCount: 2, reclaimedTokens: 123 }
    },
  }
  registerVmemCommands(ctx, runtime)
  assert.deepEqual(
    definitions.map((definition) => definition.name),
    ['vmem', 'vmem-fold', 'vmem-recall']
  )
  const session = { id: 'session-test' }
  assert.deepEqual(await definitions[0].handler({ agent: { session }, rawInput: '' }), {
    kind: 'success',
    text: JSON.stringify({ flushCount: 1, foldedCount: 2 }, null, 2),
  })
  assert.deepEqual(await definitions[1].handler({ agent: { session }, rawInput: '' }), {
    kind: 'success',
    text: 'Folded 2 tool result(s); reclaimed 123 estimated tokens.',
  })
  assert.deepEqual(await definitions[0].handler({ agent: { session }, rawInput: 'extra' }), {
    kind: 'error',
    text: 'Usage: /vmem',
  })
  assert.deepEqual(await definitions[2].handler({ agent: {}, rawInput: 'query' }), {
    kind: 'error',
    text: 'No session available.',
  })
})

test('legacy VCC commands preserve preview and missing-session behavior', async () => {
  const { ctx, definitions } = commandRegistry()
  ctx.compaction = {
    compileSurface() {
      return '## Task\n deterministic preview'
    },
  }
  registerVccCommands(ctx)
  assert.deepEqual(
    definitions.map((definition) => definition.name),
    ['vcc', 'vcc-recall']
  )
  assert.deepEqual(await definitions[0].handler({ agent: { session: {} }, rawInput: '' }), {
    kind: 'success',
    text: '## Task\n deterministic preview',
  })
  assert.deepEqual(await definitions[0].handler({ agent: { session: {} }, rawInput: 'extra' }), {
    kind: 'error',
    text: 'Usage: /vcc (no arguments) — previews the summary the next compaction would write.',
  })
  assert.deepEqual(await definitions[1].handler({ agent: {}, rawInput: 'query' }), {
    kind: 'error',
    text: 'No session available.',
  })
})
