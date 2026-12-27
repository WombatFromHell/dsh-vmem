import { defineTool } from '@deepseek-ai/dsh-tools'
import { runVmemRecall } from './vmem-recall.js'

function sessionOf(exec, tool) {
  const session = exec.agent?.session
  if (!session) throw new Error(`${tool}: no agent session available`)
  return session
}

export function registerVmemTools(ctx, runtime) {
  ctx.tools.register(
    defineTool({
      name: 'read_ref',
      description:
        'Read an archived VMEM tool observation by obs_XXX, or read the manifest. Paging pins the artifact so later folds cannot remove it.',
      parameters: {
        refId: { type: 'string', description: 'Reference id obs_001, or manifest.' },
        startLine: { type: 'integer', description: 'Optional 1-based first line.' },
        endLine: { type: 'integer', description: 'Optional 1-based last line.' },
      },
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      timeoutMs: 60_000,
      async execute(args, exec) {
        const session = sessionOf(exec, 'read_ref')
        if (typeof args.refId !== 'string' || args.refId.trim().length === 0) {
          throw new Error('read_ref: refId is required (obs_XXX or manifest)')
        }
        return runtime.readRef(session, args)
      },
    })
  )

  ctx.tools.register(
    defineTool({
      name: 'vmem_recall',
      description:
        'Search the current DSH session, including compacted/shadowed history. Use query, page, scope, expand, startLine/endLine, and maxBytes for bounded full-content reads.',
      parameters: {
        query: { type: 'string', description: 'Keywords or regex; #N:path drills into an entry.' },
        expand: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Event seq indices to expand.',
        },
        page: { type: 'integer', description: 'Search result page (default 1).' },
        scope: {
          type: 'string',
          enum: ['lineage', 'all'],
          description: 'Live lineage (default) or full log.',
        },
        mode: {
          type: 'string',
          enum: ['hybrid', 'touched'],
          description: 'Search or touched-files mode.',
        },
        startLine: { type: 'integer', description: 'First line for expand output.' },
        endLine: { type: 'integer', description: 'Last line for expand output.' },
        maxBytes: { type: 'integer', description: 'Per-entry UTF-8 byte cap; 0 disables the cap.' },
      },
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      timeoutMs: 60_000,
      isConcurrencySafe: true,
      async execute(args, exec) {
        return runVmemRecall(sessionOf(exec, 'vmem_recall'), args ?? {})
      },
    })
  )
}
