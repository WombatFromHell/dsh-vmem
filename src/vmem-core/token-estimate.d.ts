/**
 * Ported from pi-vcc `src/core/token-estimate.ts` so vmem's token math stops
 * guessing. Calibration matters because every gate decision divides chars by
 * this ratio; a wrong ratio mis-times folding by the same factor.
 */
export declare const DEFAULT_CHARS_PER_TOKEN = 4;
export declare const MIN_CHARS_PER_TOKEN = 2;
export declare const MAX_CHARS_PER_TOKEN = 6;
export type TokenEstimateMode = "heuristic" | "calibrated";
export interface TokenEstimateCalibration {
    mode: TokenEstimateMode;
    charsPerToken: number;
    sourceChars?: number;
    sourceTokens?: number;
    rawCharsPerToken?: number;
}
export declare const calibrateCharsPerToken: (sourceChars: number, sourceTokens: number | undefined) => TokenEstimateCalibration;
export declare const estimateTokensFromChars: (chars: number, charsPerToken?: number) => number;
/** Chars attributed to one image part (4800 chars ≈ 1200 tokens at 4 c/t). */
export declare const IMAGE_CONTENT_CHARS = 4800;
/**
 * Char length of a message's content, counting every part the provider bills:
 * text, thinking, toolCall name+arguments, image, and nested toolResult.
 */
export declare const estimateMessageContentChars: (content: unknown) => number;
export declare const estimateMessageContentTokens: (content: unknown, charsPerToken?: number) => number;
//# sourceMappingURL=token-estimate.d.ts.map