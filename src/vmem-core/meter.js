import { estimateTextTokens } from './gate.js'
import { appendLineSafeNoFollow } from './store.js'
const TRAILING_HISTORY_KEYS = new Set(['messages', 'input', 'contents'])
function canonicalSerialize(value, isTopLevel = false) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null'
  }
  if (Array.isArray(value)) {
    const items = value.map((item) => canonicalSerialize(item, false))
    return `[${items.join(',')}]`
  }
  const record = value
  const keys = Object.keys(record).filter((key) => record[key] !== undefined)
  keys.sort((a, b) => {
    if (isTopLevel) {
      const aTrailing = TRAILING_HISTORY_KEYS.has(a) ? 1 : 0
      const bTrailing = TRAILING_HISTORY_KEYS.has(b) ? 1 : 0
      if (aTrailing !== bTrailing) {
        return aTrailing - bTrailing
      }
    }
    return a < b ? -1 : a > b ? 1 : 0
  })
  const parts = keys.map(
    (key) => `${JSON.stringify(key)}:${canonicalSerialize(record[key], false)}`
  )
  return `{${parts.join(',')}}`
}
export function serializePayloadForPrefix(payload) {
  if (typeof payload === 'string') {
    return payload
  }
  return canonicalSerialize(payload, true)
}
export function computeCommonPrefixChars(a, b) {
  const limit = Math.min(a.length, b.length)
  let i = 0
  while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) {
    i += 1
  }
  return i
}
/**
 * Own-cache accounting per arXiv:2611.22238:
 * Measures H_t = min(P_t, LCP_t) strictly against this session's own prior outbound payloads.
 */
export class OwnCacheMeter {
  metricsPath
  safeRoot
  maxHistory
  priorPrompts = []
  turnCount = 0
  cumulativePromptTokens = 0
  cumulativeCacheHitTokens = 0
  warmTurns = 0
  warmPromptTokens = 0
  warmCacheHitTokens = 0
  lastTurnHitRate = 0
  lastFlushCount = 0
  lastFaultCount = 0
  lastPinnedCount = 0
  lastFoldedCount = 0
  constructor(options = {}) {
    this.metricsPath = options.metricsPath
    this.safeRoot = options.safeRoot
    this.maxHistory = options.maxHistory ?? 8
  }
  recordRequest(payload, snapshot = {}) {
    const serialized = serializePayloadForPrefix(payload)
    const promptTokens = estimateTextTokens(serialized)
    const isFirstTurn = this.turnCount === 0
    let maxLcpChars = 0
    for (const prior of this.priorPrompts) {
      const common = computeCommonPrefixChars(serialized, prior)
      if (common > maxLcpChars) {
        maxLcpChars = common
      }
    }
    const lcpTokens = Math.floor(maxLcpChars / 4)
    const cacheHitTokens = Math.min(promptTokens, lcpTokens)
    const hitRate = promptTokens > 0 ? cacheHitTokens / promptTokens : 0
    this.turnCount += 1
    this.cumulativePromptTokens += promptTokens
    this.cumulativeCacheHitTokens += cacheHitTokens
    this.lastTurnHitRate = hitRate
    if (!isFirstTurn) {
      this.warmTurns += 1
      this.warmPromptTokens += promptTokens
      this.warmCacheHitTokens += cacheHitTokens
    }
    if (snapshot.flushCount !== undefined) this.lastFlushCount = snapshot.flushCount
    if (snapshot.faultCount !== undefined) this.lastFaultCount = snapshot.faultCount
    if (snapshot.pinnedCount !== undefined) this.lastPinnedCount = snapshot.pinnedCount
    if (snapshot.foldedCount !== undefined) this.lastFoldedCount = snapshot.foldedCount
    this.priorPrompts.push(serialized)
    if (this.priorPrompts.length > this.maxHistory) {
      this.priorPrompts.shift()
    }
    const cumulativeHitRate =
      this.cumulativePromptTokens > 0
        ? this.cumulativeCacheHitTokens / this.cumulativePromptTokens
        : 0
    const record = {
      turn: this.turnCount,
      timestamp: new Date().toISOString(),
      promptTokens,
      lcpTokens,
      cacheHitTokens,
      hitRate,
      isFirstTurn,
      didFlush: snapshot.didFlush ?? false,
      cumulativePromptTokens: this.cumulativePromptTokens,
      cumulativeCacheHitTokens: this.cumulativeCacheHitTokens,
      cumulativeHitRate,
      flushCount: this.lastFlushCount,
      faultCount: this.lastFaultCount,
      pinnedCount: this.lastPinnedCount,
      foldedCount: this.lastFoldedCount,
    }
    if (this.metricsPath) {
      appendLineSafeNoFollow(this.metricsPath, `${JSON.stringify(record)}\n`, this.safeRoot)
    }
    return record
  }
  getStats() {
    return {
      turns: this.turnCount,
      lastTurnHitRate: this.lastTurnHitRate,
      cumulativePromptTokens: this.cumulativePromptTokens,
      cumulativeCacheHitTokens: this.cumulativeCacheHitTokens,
      cumulativeHitRate:
        this.cumulativePromptTokens > 0
          ? this.cumulativeCacheHitTokens / this.cumulativePromptTokens
          : 0,
      warmTurns: this.warmTurns,
      warmCumulativeHitRate:
        this.warmPromptTokens > 0 ? this.warmCacheHitTokens / this.warmPromptTokens : 0,
      flushCount: this.lastFlushCount,
      faultCount: this.lastFaultCount,
      pinnedCount: this.lastPinnedCount,
      foldedCount: this.lastFoldedCount,
    }
  }
  reset() {
    this.priorPrompts = []
    this.turnCount = 0
    this.cumulativePromptTokens = 0
    this.cumulativeCacheHitTokens = 0
    this.warmTurns = 0
    this.warmPromptTokens = 0
    this.warmCacheHitTokens = 0
    this.lastTurnHitRate = 0
    this.lastFlushCount = 0
    this.lastFaultCount = 0
    this.lastPinnedCount = 0
    this.lastFoldedCount = 0
  }
}
//# sourceMappingURL=meter.js.map
