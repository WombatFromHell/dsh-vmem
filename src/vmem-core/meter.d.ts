import type { MeterSnapshotInput, MeterStats, MeterTurnRecord } from "./types.ts";
export declare function serializePayloadForPrefix(payload: unknown): string;
export declare function computeCommonPrefixChars(a: string, b: string): number;
export interface OwnCacheMeterOptions {
    metricsPath?: string;
    safeRoot?: string;
    maxHistory?: number;
}
/**
 * Own-cache accounting per arXiv:2611.22238:
 * Measures H_t = min(P_t, LCP_t) strictly against this session's own prior outbound payloads.
 */
export declare class OwnCacheMeter {
    private readonly metricsPath?;
    private readonly safeRoot?;
    private readonly maxHistory;
    private priorPrompts;
    private turnCount;
    private cumulativePromptTokens;
    private cumulativeCacheHitTokens;
    private warmTurns;
    private warmPromptTokens;
    private warmCacheHitTokens;
    private lastTurnHitRate;
    private lastFlushCount;
    private lastFaultCount;
    private lastPinnedCount;
    private lastFoldedCount;
    constructor(options?: OwnCacheMeterOptions);
    recordRequest(payload: unknown, snapshot?: MeterSnapshotInput): MeterTurnRecord;
    getStats(): MeterStats;
    reset(): void;
}
//# sourceMappingURL=meter.d.ts.map