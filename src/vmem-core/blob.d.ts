export declare const BLOB_CHUNK_BYTES: number;
export declare const BLOB_HEADER_BYTES = 64;
export declare const BLOB_CHUNK_ENTRY_BYTES = 16;
export declare const BLOB_CODEC = "chunked-zstd-v1";
export interface BlobHeader {
    readonly version: number;
    readonly chunkCount: number;
    readonly totalRawBytes: number;
    readonly totalLines: number;
    readonly contentSha256: string;
}
export interface BlobChunkMeta {
    readonly offset: number;
    readonly storedLength: number;
    readonly rawLength: number;
    readonly lineCount: number;
    readonly encoding: number;
}
export interface BlobIndex extends BlobHeader {
    readonly chunks: readonly BlobChunkMeta[];
}
export interface EncodedBlob {
    readonly data: Buffer;
    readonly sha256: string;
    readonly totalRawBytes: number;
    readonly totalLines: number;
    readonly chunkCount: number;
}
export declare const sha256Hex: (data: Buffer | string) => string;
export declare function encodeChunkedBlob(text: string): EncodedBlob;
export declare function parseBlobHeader(data: Buffer): BlobHeader;
export declare function parseBlobChunkTable(prefix: Buffer, header: BlobHeader, totalFileBytes: number): BlobChunkMeta[];
export declare function parseChunkedBlobIndex(data: Buffer): BlobIndex;
export declare function decodeChunkBuffer(meta: BlobChunkMeta, stored: Buffer): Buffer;
export declare function decodeChunkText(meta: BlobChunkMeta, stored: Buffer): string;
export declare function verifyChunkedBlob(data: Buffer, expectedSha256?: string): BlobIndex;
export declare function decodeChunkedBlob(data: Buffer, expectedSha256?: string): string;
//# sourceMappingURL=blob.d.ts.map