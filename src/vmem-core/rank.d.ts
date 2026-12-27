import type { VmemMessageLike } from "./types.ts";
/**
 * Ported from pi-vcc `src/core/rank.ts`: which blocks earn space in a summary.
 * pi-vcc measured the difference — its LARGE bucket scored -5.0 pp against
 * full-context success, CRITICAL -2.3 pp — so selection, not just budgeting,
 * is what keeps a compacted session on task.
 *
 * Scores follow pi-vcc's shape: state changes and failures outrank narration.
 */
export type BlockKind = "error" | "edit" | "command" | "test" | "note";
export interface RankedBlock {
    readonly kind: BlockKind;
    readonly text: string;
    readonly score: number;
    /** Position in the summarized range; breaks score ties deterministically. */
    readonly index: number;
}
/** Pull the signal-bearing blocks out of a summarized range, in range order. */
export declare function extractBlocks(messages: readonly VmemMessageLike[]): RankedBlock[];
/**
 * Greedy selection: highest score first, earliest position on ties, each block
 * charged against the budget. Deterministic by construction — no clock, no
 * randomness, no Set iteration order.
 */
export declare function selectBlocks(blocks: readonly RankedBlock[], budgetChars: number): RankedBlock[];
//# sourceMappingURL=rank.d.ts.map