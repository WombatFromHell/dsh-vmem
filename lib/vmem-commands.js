import { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import { parseRecallScope } from '../src/core/recall-scope.js'
import { runVmemRecall } from './vmem-recall.js'

function sessionOf(invocation) {
  return invocation.agent?.session
}

export function registerVmemCommands(ctx, runtime) {
  ctx.commands.register({
    definitionId: CommandDefinitionId('dsh-vmem/command-vmem'),
    name: 'vmem',
    description: 'Show VMEM folding, pinning, and cache-debt status for this session',
    async handler(invocation) {
      const session = sessionOf(invocation)
      if (!session) return { kind: 'error', text: 'No session available.' }
      if ((invocation.rawInput ?? '').trim()) return { kind: 'error', text: 'Usage: /vmem' }
      const stats = await runtime.status(session)
      return { kind: 'success', text: JSON.stringify(stats, null, 2) }
    },
  })

  ctx.commands.register({
    definitionId: CommandDefinitionId('dsh-vmem/command-vmem-fold'),
    name: 'vmem-fold',
    description: 'Force one VMEM cold-tool-result fold batch for this session',
    async handler(invocation) {
      const session = sessionOf(invocation)
      if (!session) return { kind: 'error', text: 'No session available.' }
      if ((invocation.rawInput ?? '').trim()) return { kind: 'error', text: 'Usage: /vmem-fold' }
      try {
        const result = await runtime.forceFold(session)
        return {
          kind: 'success',
          text: `Folded ${result.foldedCount} tool result(s); reclaimed ${result.reclaimedTokens} estimated tokens.`,
        }
      } catch (error) {
        return {
          kind: 'error',
          text: `vmem-fold failed: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
    },
  })

  ctx.commands.register({
    definitionId: CommandDefinitionId('dsh-vmem/command-vmem-recall'),
    name: 'vmem-recall',
    description: 'Search current and archived session history with vmem_recall',
    async handler(invocation) {
      const session = sessionOf(invocation)
      if (!session) return { kind: 'error', text: 'No session available.' }
      const { scope, text } = parseRecallScope(invocation.rawInput ?? '')
      const mode = /(^|\s)touched(\s|$)/i.test(text) ? 'touched' : 'hybrid'
      const query = text
        .replace(/\btouched\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim()
      try {
        return {
          kind: 'success',
          text: await runVmemRecall(session, { scope, mode, query: query || undefined, page: 1 }),
        }
      } catch (error) {
        return {
          kind: 'error',
          text: `vmem-recall failed: ${error instanceof Error ? error.message : String(error)}`,
        }
      }
    },
  })
}
