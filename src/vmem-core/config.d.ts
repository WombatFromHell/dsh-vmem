import type { GateMode } from "./types.ts";
export type CompactionMode = "vmem" | "delegate";
export interface VmemFileConfig {
    mode?: GateMode;
    hotWindowTurns?: number;
    minBatchTokens?: number;
    minimumRequestsSinceCompaction?: number;
    firstCompactionRequestScale?: number;
    cachePriceRatio?: number;
    localHighWaterRatio?: number;
    estimatedRemainingTurns?: number;
    hardCeilingRatio?: number;
    enableHsaEmptyWrap?: boolean;
    maxReadRefBytes?: number;
    retentionDays?: number;
    contextWindow?: number;
    /** customType values excluded from summarizer input (pi-vcc parity). */
    skipCustomTypes?: string[];
    compaction?: {
        enabled?: boolean;
        mode?: CompactionMode;
    };
}
export interface ResolvedVmemConfig {
    mode: GateMode;
    hotWindowTurns: number;
    minBatchTokens: number;
    minimumRequestsSinceCompaction: number;
    firstCompactionRequestScale: number;
    cachePriceRatio: number;
    localHighWaterRatio: number;
    estimatedRemainingTurns: number;
    hardCeilingRatio: number;
    enableHsaEmptyWrap: boolean;
    maxReadRefBytes: number;
    retentionDays: number;
    contextWindow?: number;
    skipCustomTypes: string[];
    compaction: {
        enabled: boolean;
        mode: CompactionMode;
    };
}
export declare const DEFAULT_RETENTION_DAYS = 7;
export type ConfigKey = keyof VmemFileConfig | "compaction.enabled" | "compaction.mode";
/** Tolerant parse of `pi-vmem-config.json`. Unknown keys are ignored; bad values are dropped. */
export declare function parseVmemConfig(raw: string | undefined): VmemFileConfig;
/** env > file > default. Out-of-range values fall through to the next source. */
export declare function resolveVmemConfig(file: VmemFileConfig, env: NodeJS.ProcessEnv): ResolvedVmemConfig;
export declare function hasExplicitOverride(key: ConfigKey, file: VmemFileConfig, env: NodeJS.ProcessEnv): boolean;
//# sourceMappingURL=config.d.ts.map