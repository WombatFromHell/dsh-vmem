// dsh-vcc: vcc_recall tool registration. The pure algorithm lives in
// recall-core.js so VMEM can use the same DSH recall without Cordis imports.

import { defineTool } from '@deepseek-ai/dsh-tools'
import { runRecallDsh } from './recall-core.js'

export { runRecall } from './recall-core.js'

/** Register the vcc_recall tool. `exec.agent.session` is the calling session. */
export function registerRecallTool(ctx) {
  ctx.tools.register(
    defineTool({
      name: 'vcc_recall',
      description:
        'Recall earlier parts of the current session — decisions made, files touched, commands run, ' +
        'including anything dropped by compaction and the reasoning that preceded the visible text. ' +
        'Reach for this before telling the user you no longer have the context. Plain keywords work ' +
        'best; a regex pattern is also accepted. Results are paged (page); pass expand with entry ' +
        "indices to read full untruncated content. Use mode:'touched' to list files worked on in " +
        "this session with their entry indices, and #N:path to drill into a file's content from an " +
        'entry (#N:path:full for all lines). Note: apply_patch paths (inside the diff payload) and ' +
        'bash redirects do not appear in the touched index. Only the current session is searchable — ' +
        'earlier sessions are not. Entry indices (#N) are event seqs, the same numbers the ' +
        'compaction summary uses in its (#N) references.',
      parameters: {
        query: {
          type: 'string',
          description:
            "What to recall, in plain keywords (e.g. 'redis cache decision'). Multi-word queries are ranked by relevance. A regex pattern also works. A query of the form #N:path (e.g. #42:auth.ts) drills into a file's content from that entry.",
        },
        expand: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Entry indices to return full untruncated content for',
        },
        page: {
          type: 'integer',
          description: 'Page number (1-based) for paginated search results. Default: 1.',
        },
        scope: {
          type: 'string',
          enum: ['lineage', 'all'],
          description:
            "Default 'lineage' covers the live conversation path. Use 'all' to also reach messages from other branches, such as turns that were edited or retried.",
        },
        mode: {
          type: 'string',
          enum: ['hybrid', 'touched'],
          description:
            'What to show. hybrid (default) = normal search; touched = aggregated files-by-path with entry indices.',
        },
      },
      output: {
        schema: { type: 'string' },
        render: (_args, text) => [{ type: 'text', text }],
      },
      timeoutMs: 60_000,
      isConcurrencySafe: true,
      async execute(args, exec) {
        const session = exec.agent?.session
        if (!session) {
          throw new Error(
            'vcc_recall: no agent session available; this tool only works inside an agent conversation.'
          )
        }
        return runRecallDsh(session, args ?? {})
      },
    })
  )
}
