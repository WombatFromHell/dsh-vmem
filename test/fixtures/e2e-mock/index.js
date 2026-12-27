import { LlmAdapter } from '@deepseek-ai/dsh-llm'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'e2e-mock'
export const inject = ['llm', 'tools']

function textOf(message) {
  return (
    message?.content
      ?.filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('') ?? ''
  )
}

function* call(tool, id, args) {
  const argumentsJson = JSON.stringify(args)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name: tool, argumentsDelta: argumentsJson }
  yield {
    type: 'block-end',
    index: 0,
    block: { type: 'tool-call', id, name: tool, arguments: argumentsJson },
  }
  yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5 } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

class MockAdapter extends LlmAdapter {
  async resolveModel(provider, model) {
    return { provider, id: model, name: model, context: { contextWindow: 1000 } }
  }

  async *stream(options) {
    options.signal?.throwIfAborted()
    const last = options.messages.at(-1)
    const tools = options.tools?.map((tool) => tool.name) ?? []
    if (!tools.includes('vmem_recall')) {
      const text = 'E2E_TITLE'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (last?.role !== 'tool') {
      if (tools.includes('e2e_large')) {
        yield* call('e2e_large', 'e2e-large-call', {})
      } else {
        yield* call('vmem_recall', 'e2e-recall-call', { query: 'E2E_LARGE_MARKER' })
      }
      return
    }
    if (last.toolCallId === 'e2e-large-call') {
      yield* call('vmem_recall', 'e2e-recall-call', { query: 'E2E_LARGE_MARKER' })
      return
    }
    if (last.toolCallId === 'e2e-recall-call') {
      yield* call('read_ref', 'e2e-read-ref-call', { refId: 'obs_001' })
      return
    }
    const text = `E2E_REPLY:${textOf(last)}`
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'usage', usage: { inputTokens: 10, outputTokens: text.length } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export function apply(ctx) {
  ctx.llm.registerAdapter(['e2e-mock'], new MockAdapter())
  ctx.tools.register(
    defineTool({
      name: 'e2e_large',
      description: 'Return a deterministic large text payload for the VMEM integration test.',
      parameters: {},
      output: {
        schema: { type: 'string' },
        render: (_args, value) => [{ type: 'text', text: value }],
      },
      async execute() {
        return `E2E_LARGE_MARKER:${'x'.repeat(2000)}`
      },
    })
  )
}
