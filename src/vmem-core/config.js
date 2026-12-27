import { DEFAULT_ENGINE_SETTINGS } from './gate.js'
export const DEFAULT_RETENTION_DAYS = 7
const NUMBERS = {
  hotWindowTurns: {
    env: 'VMEM_HOT_WINDOW',
    def: DEFAULT_ENGINE_SETTINGS.hotWindowTurns,
    min: 0,
    int: true,
  },
  minBatchTokens: {
    env: 'VMEM_MIN_BATCH_TOKENS',
    def: DEFAULT_ENGINE_SETTINGS.minBatchTokens,
    min: 1,
    int: true,
  },
  minimumRequestsSinceCompaction: {
    env: 'VMEM_MIN_REQUESTS_BETWEEN',
    def: DEFAULT_ENGINE_SETTINGS.minimumRequestsSinceCompaction,
    min: 0,
    int: true,
  },
  firstCompactionRequestScale: {
    env: 'VMEM_FIRST_FOLD_SCALE',
    def: DEFAULT_ENGINE_SETTINGS.firstCompactionRequestScale,
    min: 1,
  },
  cachePriceRatio: {
    env: 'VMEM_CACHE_PRICE_RATIO',
    def: DEFAULT_ENGINE_SETTINGS.cachePriceRatio,
    min: 0,
    max: 1,
  },
  localHighWaterRatio: {
    env: 'VMEM_LOCAL_HIGH_WATER',
    def: DEFAULT_ENGINE_SETTINGS.localHighWaterRatio,
    min: 0.1,
    max: 0.99,
  },
  estimatedRemainingTurns: {
    env: 'VMEM_ESTIMATED_REMAINING_TURNS',
    def: DEFAULT_ENGINE_SETTINGS.estimatedRemainingTurns,
    min: 1,
    int: true,
  },
  hardCeilingRatio: {
    env: 'VMEM_HARD_CEILING',
    def: DEFAULT_ENGINE_SETTINGS.hardCeilingRatio,
    min: 0.1,
    max: 0.99,
  },
  maxReadRefBytes: {
    env: 'VMEM_READ_REF_MAX_BYTES',
    def: DEFAULT_ENGINE_SETTINGS.maxReadRefBytes,
    min: 0,
    int: true,
  },
  retentionDays: { env: 'VMEM_RETENTION_DAYS', def: DEFAULT_RETENTION_DAYS, min: 0, int: true },
  contextWindow: { env: 'VMEM_CONTEXT_WINDOW', def: 0, min: 8_192, int: true },
}
const ENV_KEYS = {
  mode: 'VMEM_MODE',
  hotWindowTurns: NUMBERS.hotWindowTurns.env,
  minBatchTokens: NUMBERS.minBatchTokens.env,
  minimumRequestsSinceCompaction: NUMBERS.minimumRequestsSinceCompaction.env,
  firstCompactionRequestScale: NUMBERS.firstCompactionRequestScale.env,
  cachePriceRatio: NUMBERS.cachePriceRatio.env,
  localHighWaterRatio: NUMBERS.localHighWaterRatio.env,
  estimatedRemainingTurns: NUMBERS.estimatedRemainingTurns.env,
  hardCeilingRatio: NUMBERS.hardCeilingRatio.env,
  enableHsaEmptyWrap: 'VMEM_HSA_EMPTY_WRAP',
  maxReadRefBytes: NUMBERS.maxReadRefBytes.env,
  retentionDays: NUMBERS.retentionDays.env,
  contextWindow: NUMBERS.contextWindow.env,
  'compaction.enabled': 'VMEM_INTERCEPT_COMPACT',
  'compaction.mode': 'VMEM_COMPACTION',
  skipCustomTypes: 'VMEM_SKIP_CUSTOM_TYPES',
  compaction: 'VMEM_COMPACTION',
}
const MODES = ['api', 'local', 'auto']
const COMPACTION_MODES = ['vmem', 'delegate']
// shortcut: "vctx" is the pre-rename mode name, accepted as an alias; drop once no config uses it
const COMPACTION_ALIASES = { vctx: 'vmem' }
const compactionMode = (value) =>
  value === undefined || value === null
    ? undefined
    : (COMPACTION_ALIASES[String(value)] ?? String(value))
const FALSEY = new Set(['0', 'false', 'no', 'off'])
const TRUTHY = new Set(['1', 'true', 'yes', 'on'])
function inRange(value, spec) {
  if (spec.min !== undefined && value < spec.min) return false
  if (spec.max !== undefined && value > spec.max) return false
  return true
}
function finish(value, spec) {
  return spec.int ? Math.floor(value) : value
}
function fromEnv(raw, spec) {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || !inRange(parsed, spec)) return undefined
  return finish(parsed, spec)
}
function fromFile(value, spec) {
  if (typeof value !== 'number' || !Number.isFinite(value) || !inRange(value, spec))
    return undefined
  return finish(value, spec)
}
function fromEnvBool(raw) {
  const value = raw?.trim().toLowerCase()
  if (!value) return undefined
  if (FALSEY.has(value)) return false
  if (TRUTHY.has(value)) return true
  return undefined
}
/** Comma-separated env list wins over the file array; both empty -> []. */
function resolveStringList(envRaw, fileValue) {
  const fromEnv = envRaw
    ?.split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  if (fromEnv && fromEnv.length > 0) return fromEnv
  return fileValue ?? []
}
function pick(envRaw, fileValue, allowed, fallback) {
  const fromEnvValue = allowed.find((v) => v === envRaw?.trim())
  if (fromEnvValue !== undefined) return fromEnvValue
  if (allowed.some((v) => v === fileValue)) return fileValue
  return fallback
}
/** Tolerant parse of `pi-vmem-config.json`. Unknown keys are ignored; bad values are dropped. */
export function parseVmemConfig(raw) {
  if (!raw?.trim()) return {}
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const source = parsed
  const out = {}
  for (const [key, spec] of Object.entries(NUMBERS)) {
    const value = fromFile(source[key], spec)
    if (value !== undefined) out[key] = value
  }
  const mode = MODES.find((m) => m === source.mode)
  if (mode) out.mode = mode
  if (typeof source.enableHsaEmptyWrap === 'boolean')
    out.enableHsaEmptyWrap = source.enableHsaEmptyWrap
  if (Array.isArray(source.skipCustomTypes)) {
    const types = source.skipCustomTypes.filter((t) => typeof t === 'string' && t.trim().length > 0)
    if (types.length > 0) out.skipCustomTypes = types
  }
  const compaction = source.compaction
  if (compaction && typeof compaction === 'object' && !Array.isArray(compaction)) {
    const block = compaction
    if (typeof block.enabled === 'boolean') out.compaction = { enabled: block.enabled }
    const compactionMode = COMPACTION_MODES.find((m) => m === block.mode)
    if (compactionMode) out.compaction = { ...out.compaction, mode: compactionMode }
  }
  return out
}
/** env > file > default. Out-of-range values fall through to the next source. */
export function resolveVmemConfig(file, env) {
  const num = (key) =>
    fromEnv(env[NUMBERS[key].env], NUMBERS[key]) ??
    fromFile(file[key], NUMBERS[key]) ??
    NUMBERS[key].def
  const contextWindow =
    fromEnv(env[NUMBERS.contextWindow.env], NUMBERS.contextWindow) ??
    fromFile(file.contextWindow, NUMBERS.contextWindow)
  return {
    mode: pick(env.VMEM_MODE, file.mode, MODES, DEFAULT_ENGINE_SETTINGS.mode),
    hotWindowTurns: num('hotWindowTurns'),
    minBatchTokens: num('minBatchTokens'),
    minimumRequestsSinceCompaction: num('minimumRequestsSinceCompaction'),
    firstCompactionRequestScale: num('firstCompactionRequestScale'),
    cachePriceRatio: num('cachePriceRatio'),
    localHighWaterRatio: num('localHighWaterRatio'),
    estimatedRemainingTurns: num('estimatedRemainingTurns'),
    hardCeilingRatio: num('hardCeilingRatio'),
    enableHsaEmptyWrap:
      fromEnvBool(env.VMEM_HSA_EMPTY_WRAP) ??
      file.enableHsaEmptyWrap ??
      DEFAULT_ENGINE_SETTINGS.enableHsaEmptyWrap,
    maxReadRefBytes: num('maxReadRefBytes'),
    retentionDays: num('retentionDays'),
    contextWindow,
    skipCustomTypes: resolveStringList(env.VMEM_SKIP_CUSTOM_TYPES, file.skipCustomTypes),
    compaction: {
      enabled: fromEnvBool(env.VMEM_INTERCEPT_COMPACT) ?? file.compaction?.enabled ?? true,
      mode: pick(
        compactionMode(env.VMEM_COMPACTION),
        compactionMode(file.compaction?.mode),
        COMPACTION_MODES,
        'vmem'
      ),
    },
  }
}
export function hasExplicitOverride(key, file, env) {
  const raw = env[ENV_KEYS[key]]
  if (raw !== undefined && raw.trim()) return true
  if (key === 'compaction.enabled') return typeof file.compaction?.enabled === 'boolean'
  if (key === 'compaction.mode') return typeof file.compaction?.mode === 'string'
  return file[key] !== undefined
}
//# sourceMappingURL=config.js.map
