import type { EngineConfig, GateDecision, GateMode, ResolvedGateMode, RuntimeContextInfo, VmemMessageLike } from "./types.ts";
export declare const DEFAULT_ENGINE_SETTINGS: Omit<EngineConfig, "sessionId" | "storageRoot">;
export declare function estimateTextTokens(text: string, charsPerToken?: number): number;
export declare function estimateContentTokens(content: unknown, charsPerToken?: number): number;
export declare function estimateMessageTokens(message: VmemMessageLike, charsPerToken?: number): number;
export declare function estimateMessagesTokens(messages: readonly VmemMessageLike[], charsPerToken?: number): number;
export declare function isLocalProvider(provider?: string, baseUrl?: string, options?: {
    hasModelCost?: boolean;
}): boolean;
export declare function detectGateMode(runtime: Pick<RuntimeContextInfo, "provider" | "baseUrl" | "hasModelCost">, configuredMode: GateMode): ResolvedGateMode;
export type ApiGateConfig = Pick<EngineConfig, "estimatedRemainingTurns" | "cachePriceRatio" | "minBatchTokens" | "hardCeilingRatio">;
export type LocalGateConfig = Pick<EngineConfig, "localHighWaterRatio" | "minBatchTokens">;
export declare function shouldFlushApi(coldTokensB: number, suffixTokensS: number, totalTokens: number, contextWindow: number, config: ApiGateConfig, cacheWriteMultiplier?: number): GateDecision;
export declare function shouldFlushLocal(coldTokensB: number, totalTokens: number, contextWindow: number, config: LocalGateConfig): GateDecision;
export interface EvaluateGateInput {
    coldTokensB: number;
    suffixTokensS: number;
    totalTokens: number;
    runtime: RuntimeContextInfo;
    config: Pick<EngineConfig, "mode" | "estimatedRemainingTurns" | "cachePriceRatio" | "minBatchTokens" | "hardCeilingRatio" | "localHighWaterRatio">;
}
export declare function computeAdaptiveMinBatchTokens(effectiveContextWindow: number, capTokens?: number): number;
export declare function evaluateGate(input: EvaluateGateInput): GateDecision;
//# sourceMappingURL=gate.d.ts.map