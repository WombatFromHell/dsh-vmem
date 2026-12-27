/**
 * Deterministic recall over the raw session JSONL. The session file is the
 * archive: folding rewrites only the projection, so this search covers folded,
 * unfolded and compaction-dropped content with no model calls (invariant 9)
 * and no history mutation (invariants 1-3).
 *
 * Design borrowed from pi-vcc's recall (MIT, credited in README): ranked OR
 * search, honest truncation, one action per call. Kept deliberately small —
 * no regex, paging, touched-mode or branch scope until measured demand.
 */
export interface RecallHit {
    n: number;
    id: string;
    role: string;
    toolName?: string;
    score: number;
    snippet: string;
}
export interface RecallSearchOptions {
    query: string;
    skipCustomTypes?: readonly string[];
    maxHits?: number;
    leafId?: string | null;
}
export interface RecallSearchResult {
    hits: RecallHit[];
    totalHits: number;
    hitsCapped: boolean;
    totalRows: number;
    note?: string;
}
export interface RecallExpandOptions {
    maxBytes?: number;
    startLine?: number;
    endLine?: number;
    skipCustomTypes?: readonly string[];
    leafId?: string | null;
}
export interface RecallExpandResult {
    found: boolean;
    n: number;
    role?: string;
    text: string;
    totalRows: number;
    totalLines: number;
    startLine: number;
    endLine: number;
    truncated: boolean;
}
export declare function recallSearch(sessionFile: string, options: RecallSearchOptions): Promise<RecallSearchResult>;
export declare function recallExpand(sessionFile: string, n: number, options?: RecallExpandOptions): Promise<RecallExpandResult>;
/** Return recall row numbers for raw entry IDs, preserving root-to-leaf order. */
export declare function recallRowNumbers(sessionFile: string, entryIds: readonly string[], options?: {
    skipCustomTypes?: readonly string[];
    leafId?: string | null;
}): number[];
//# sourceMappingURL=recall.d.ts.map