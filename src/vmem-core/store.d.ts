import type { ManifestEntry } from "./types.ts";
export declare const DEFAULT_MAX_READ_REF_BYTES = 32768;
/**
 * Ensures `baseDir` and each relative child segment exist as non-symlink directories
 * with 0o700 permissions and resolve strictly inside `realpath(baseDir)`.
 */
export declare function ensureSafeDirectoryChain(baseDir: string, relativeSegments: readonly string[]): string;
/**
 * Appends a single UTF-8 line to `filePath` without following symlinks on the target file
 * or its parent directory, enforcing 0o700 directory and 0o600 file modes.
 */
export declare function appendLineSafeNoFollow(filePath: string, line: string, safeRoot?: string): void;
export declare function sanitizeSessionId(sessionId: string): string;
export declare function formatRefId(seq: number): string;
export declare function formatByteSize(bytes: number): string;
export declare function countLines(text: string): number;
export declare function normalizeArtifactPath(rawPath: string): string;
export interface ArtifactInfo {
    artifactKey: string;
    summaryTarget: string;
}
export declare function extractArtifactInfo(toolName: string, input: Record<string, unknown>): ArtifactInfo;
export declare function formatPagedOutHandle(refId: string, toolName: string, summaryTarget: string, lines: number, bytes: number, provenance?: string): string;
/**
 * What a codemode script actually ran, so a folded handle stays self-describing once the
 * script body is gone: the bare tool name would read as an opaque "codemode" result.
 */
export declare function formatCodemodeProvenance(nestedCalls: unknown): string | undefined;
export interface StoredRefWriteResult {
    filePath: string;
    lines: number;
    bytes: number;
    sha256: string;
}
export interface StoredRefReadResult {
    found: boolean;
    text: string;
    totalLines: number;
    startLine: number;
    endLine: number;
    truncated?: boolean;
    nextStartLine?: number;
    error?: string;
}
export interface WriteRefOptions {
    allowOverwrite?: boolean;
}
export interface ReadRefOptions {
    maxBytes?: number;
}
export declare class VirtualContextStore {
    readonly storageRoot: string;
    readonly sessionId: string;
    readonly sanitizedSessionId: string;
    readonly sessionDir: string;
    readonly refsDir: string;
    readonly blobsDir: string;
    readonly manifestPath: string;
    readonly metricsPath: string;
    constructor(storageRoot: string, sessionId: string);
    getBlobPath(sha256: string): string;
    private loadAnchors;
    getMaxRefSeq(): number;
    private verifyOrWriteBlob;
    private appendAnchor;
    writeRef(refId: string, content: string, options?: WriteRefOptions): StoredRefWriteResult;
    private readAnchoredRef;
    readRef(refId: string, startLine?: number, endLine?: number, options?: ReadRefOptions): StoredRefReadResult;
    formatManifest(entries: readonly ManifestEntry[], startLine?: number, endLine?: number, options?: ReadRefOptions): StoredRefReadResult;
    /**
     * Removes expired session directories under `storageRoot` older than `maxAgeMs`.
     * Never follows symlinks and never touches `activeSessionId`.
     */
    static pruneExpiredSessions(storageRoot: string, maxAgeMs: number, activeSessionId?: string, nowMs?: number): number;
}
export declare function sliceTextLines(rawText: string, startLine?: number, endLine?: number, maxBytes?: number): StoredRefReadResult;
//# sourceMappingURL=store.d.ts.map