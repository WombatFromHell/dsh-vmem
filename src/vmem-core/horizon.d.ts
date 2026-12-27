/**
 * Request horizon: how many more requests this task is likely to run.
 *
 * Ported from SoL-Pi's `estimateRequestHorizon`. vmem's gate multiplies savings by
 * `estimatedRemainingTurns`, a config guess; this replaces the guess with intervals
 * measured from the session, so a long-running task earns a longer horizon than a
 * short one instead of inheriting a constant.
 */
export interface HorizonEstimate {
    /** Requests to expect before the next boundary; 0 when there is nothing to learn from. */
    requests: number;
    samples: number;
}
/**
 * @param intervals requests observed between consecutive boundaries, oldest first
 * @param window upper bound: the longest interval ever seen, so a horizon can never
 *   exceed what the session has actually demonstrated
 */
export declare function estimateRequestHorizon(intervals: readonly number[], window?: number): HorizonEstimate;
/**
 * Tracks requests between boundaries. A boundary is a new user message: vmem does not
 * read plan steps, and a new instruction is the closest available task unit.
 */
export declare class HorizonTracker {
    private intervals;
    private sinceBoundary;
    private window;
    /** @returns true when this call closed a boundary (and thus recorded an interval). */
    observeRequest(boundary: boolean): boolean;
    estimate(): HorizonEstimate;
    /** A new goal must not inherit the previous goal's horizon. */
    reset(): void;
    get samples(): number;
    snapshot(): {
        intervals: number[];
        sinceBoundary: number;
        window: number;
    };
    restore(snapshot: {
        intervals?: number[];
        sinceBoundary?: number;
        window?: number;
    }): void;
}
//# sourceMappingURL=horizon.d.ts.map