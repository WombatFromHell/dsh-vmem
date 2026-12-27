import type { VmemContentBlock, VmemTextBlock } from "./types.ts";
/** Explicit sentinel recommended by HSA (arXiv:2612.06911) to avoid fabricated placeholders. */
export declare const UNKNOWN_SENTINEL = "UNKNOWN";
export declare function isSearchOrLookupTool(toolName: string): boolean;
export declare function isSilentEmptyText(text: string): boolean;
export declare function formatEmptyResultEnvelope(toolName: string): string;
export interface HsaWrapResult {
    wrapped: boolean;
    content: VmemTextBlock[] | undefined;
    text: string;
}
export declare function applyHsaEmptyWrapper(toolName: string, content: readonly VmemContentBlock[], isError: boolean): HsaWrapResult;
//# sourceMappingURL=hsa.d.ts.map