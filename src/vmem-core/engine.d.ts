import { VirtualContextStore } from "./store.ts";
import type { EmergencyFoldEstimate, EngineCheckpoint, EngineConfig, EngineConfigInput, EngineStats, ForceBatchFoldResult, PageInResult, ProjectMessagesResult, RecordToolResultInput, RecordToolResultOutput, RuntimeContextInfo, VmemMessageLike } from "./types.ts";
export interface HotWindowOptions {
    projectedTokensPerMessage?: readonly number[];
    maxHotTokens?: number;
    minHotTurns?: number;
}
/**
 * Returns the first index belonging to the hot recency window.
 * Bounded by BOTH `hotWindowTurns` AND optional `maxHotTokens` (while always protecting
 * at least `minHotTurns` trailing assistant turns) so large tool payloads on tight windows
 * cannot lock 90%+ of the context inside the hot zone.
 */
export declare function computeHotStartIndex(messages: readonly VmemMessageLike[], hotWindowTurns: number, options?: HotWindowOptions): number;
export declare class VirtualContextEngine {
    readonly config: EngineConfig;
    readonly store: VirtualContextStore;
    private nextRefSeq;
    private foldedMap;
    private pinnedArtifacts;
    private refs;
    private toolCallToRef;
    private toolCallMeta;
    private manifest;
    private readonly horizon;
    private readonly debt;
    private requestsSinceFlush;
    private userMessageCount;
    private userMessageCountKnown;
    private flushCount;
    private faultCount;
    private tokensSavedTotal;
    constructor(configInput: EngineConfigInput);
    recordAndWrapToolResult(input: RecordToolResultInput): RecordToolResultOutput;
    projectMessages<TMessage extends VmemMessageLike>(messages: readonly TMessage[], runtimeInfo: RuntimeContextInfo): ProjectMessagesResult<TMessage>;
    pageInAndPin(refId: string, startLine?: number, endLine?: number): PageInResult;
    /**
     * `piTokensBefore` is Pi's own pre-compaction count (CompactionPreparation.tokensBefore), the
     * same number its threshold rule uses. vmem never judges "am I over the line" on its own
     * chars/4 estimate: mixing the two scales is what let it cancel compactions it could not clear.
     */
    canEmergencyFold<TMessage extends VmemMessageLike>(messages: readonly TMessage[], runtimeInfo: RuntimeContextInfo, piTokensBefore?: number): EmergencyFoldEstimate;
    forceBatchFold<TMessage extends VmemMessageLike>(messages: readonly TMessage[], runtimeInfo: RuntimeContextInfo): ForceBatchFoldResult<TMessage>;
    pinArtifact(artifactKey: string): boolean;
    unpinArtifact(artifactKey: string): boolean;
    isPinned(artifactKey: string): boolean;
    getPinnedArtifacts(): string[];
    getFoldedMap(): Readonly<Record<string, string>>;
    getManifestText(startLine?: number, endLine?: number): string;
    getStats(): EngineStats;
    exportCheckpoint(): EngineCheckpoint;
    restoreFromCheckpoints(entries: readonly unknown[]): boolean;
    private hasFoldedArtifact;
    private updateManifestStatus;
    private formatTruncationFooter;
    private persistCandidateRef;
    /** A new user message is a task boundary: vmem does not read plan steps. */
    private observeRequest;
    /** Measured horizon when there is one; the first fold gets a wider berth (no cache debt yet). */
    private gateConfig;
    private evaluateCandidatesGate;
    private analyzeColdCandidates;
    private applyFoldedMap;
}
//# sourceMappingURL=engine.d.ts.map