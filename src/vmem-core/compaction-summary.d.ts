import type { VmemMessageLike } from "./types.ts";
export interface DeterministicSummaryInput {
    readonly messagesToSummarize: readonly VmemMessageLike[];
    readonly turnPrefixMessages: readonly VmemMessageLike[];
    readonly isSplitTurn: boolean;
    readonly previousSummary?: string;
    readonly fileOps?: {
        readonly read: ReadonlySet<string>;
        readonly written: ReadonlySet<string>;
        readonly edited: ReadonlySet<string>;
    };
    /** Calibrated ratio; defaults to 4 when the session has not been measured. */
    readonly charsPerToken?: number;
    /** Hard cap; defaults to the size-relative budget. */
    readonly maxChars?: number;
    /** customType values excluded from summarizer input (pi-vcc parity). */
    readonly skipCustomTypes?: readonly string[];
    /** Raw-session rows to expose as executable vmem_recall expand links. */
    readonly recallRefs?: readonly number[];
}
export declare const summaryBudgetChars: (blocks: number, charsPerToken?: number) => number;
export declare function buildDeterministicSummary(input: DeterministicSummaryInput): string;
//# sourceMappingURL=compaction-summary.d.ts.map