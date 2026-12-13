import { Effect, Schema } from "effect"
import { BudgetConfigError } from "./errors.ts"
import { matchesUrl } from "./glob.ts"
import { type CollectorResult, type MetricValue, representative } from "./types.ts"

const Limit = Schema.Struct({
  max: Schema.optionalKey(Schema.Finite),
  min: Schema.optionalKey(Schema.Finite),
  eq: Schema.optionalKey(Schema.Union([Schema.Finite, Schema.String, Schema.Boolean])),
})
export type Limit = typeof Limit.Type

const Threshold = Schema.Struct({
  pct: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  abs: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
})

/** Raw budget entry: `{ "url": "/p/**", "html.brotliBytes": { "max": 40000 } }`. */
const RawBudget = Schema.Record(Schema.String, Schema.Union([Schema.String, Limit]))

export const BudgetsFile = Schema.Struct({
  regression: Schema.optionalKey(
    Schema.Struct({
      default: Schema.optionalKey(Threshold),
      metrics: Schema.optionalKey(Schema.Record(Schema.String, Threshold)),
    }),
  ),
  budgets: Schema.optionalKey(Schema.Array(RawBudget)),
})

export interface Budget {
  readonly url: string
  /** Keyed by namespaced metric, e.g. `html.brotliBytes`. */
  readonly limits: Readonly<Record<string, Limit>>
}

export interface RegressionThreshold {
  readonly pct: number
  readonly abs: number
}

export interface RegressionConfig {
  readonly default: RegressionThreshold
  readonly metrics: Readonly<Record<string, Partial<RegressionThreshold>>>
}

export interface BudgetConfig {
  readonly regression: RegressionConfig
  readonly budgets: ReadonlyArray<Budget>
}

const timing = (pct: number, abs: number, ...metrics: ReadonlyArray<string>) =>
  Object.fromEntries(metrics.map((metric) => [metric, { pct, abs }]))

/**
 * 5% for sizes and counts. Timings are noisy, so they need both a relative and an absolute
 * change before counting as a regression: +25% and +50 ms over the network and in a real
 * browser, +10% and +100 ms for Lighthouse's simulated (less noisy) timings. Lighthouse scores
 * (0-100) need a change of more than 2 points. A budgets file can override any of these.
 */
export const defaultRegression: RegressionConfig = {
  default: { pct: 5, abs: 0 },
  metrics: {
    ...timing(25, 50, "html.ttfbMs", "html.totalMs"),
    ...timing(
      25,
      50,
      ...["ttfbMs", "fcpMs", "lcpMs", "domContentLoadedMs", "loadMs", "totalBlockingMs"].map((m) => `browser.${m}`),
    ),
    "browser.cls": { pct: 25, abs: 0.02 },
    ...timing(
      10,
      100,
      ...[
        "ttfbMs",
        "fcpMs",
        "lcpMs",
        "tbtMs",
        "speedIndexMs",
        "interactiveMs",
        "renderBlockingMs",
        "mainThreadMs",
        "jsBootupMs",
      ].map((m) => `lighthouse.${m}`),
    ),
    "lighthouse.cls": { pct: 10, abs: 0.01 },
    ...timing(0, 2, ...["performance", "accessibility", "bestPractices", "seo"].map((c) => `lighthouse.${c}Score`)),
  },
}

export const emptyBudgetConfig: BudgetConfig = { regression: defaultRegression, budgets: [] }

const toBudget = (raw: Readonly<Record<string, string | Limit>>, index: number) => {
  const { url, ...rest } = raw
  if (typeof url !== "string") {
    return Effect.fail(`budgets[${index}]: "url" must be a string`)
  }
  const limits: Record<string, Limit> = {}
  for (const [metric, limit] of Object.entries(rest)) {
    if (typeof limit === "string") {
      return Effect.fail(`budgets[${index}].${metric}: expected { max | min | eq }, got a string`)
    }
    limits[metric] = limit
  }
  return Effect.succeed<Budget>({ url, limits })
}

/** Decodes the text of a perf-budgets.json file. */
export const parseBudgetConfig = Effect.fn("parseBudgetConfig")(function* (path: string, text: string) {
  const decoded = yield* Schema.decodeEffect(Schema.fromJsonString(BudgetsFile))(text).pipe(
    Effect.mapError((error) => new BudgetConfigError({ path, message: error.message })),
  )
  const budgets = yield* Effect.forEach(decoded.budgets ?? [], toBudget).pipe(
    Effect.mapError((message) => new BudgetConfigError({ path, message })),
  )
  const regression: RegressionConfig = {
    default: { ...defaultRegression.default, ...decoded.regression?.default },
    metrics: { ...defaultRegression.metrics, ...decoded.regression?.metrics },
  }
  return { regression, budgets } satisfies BudgetConfig
})

export interface BudgetViolation {
  readonly url: string
  readonly pattern: string
  readonly metric: string
  readonly actual: MetricValue
  readonly rule: "max" | "min" | "eq"
  readonly expected: MetricValue
}

const violationsOf = (limit: Limit, actual: MetricValue): ReadonlyArray<[BudgetViolation["rule"], MetricValue]> => {
  const out: Array<[BudgetViolation["rule"], MetricValue]> = []
  if (limit.max !== undefined && typeof actual === "number" && actual > limit.max) out.push(["max", limit.max])
  if (limit.min !== undefined && typeof actual === "number" && actual < limit.min) out.push(["min", limit.min])
  if (limit.eq !== undefined && actual !== limit.eq) out.push(["eq", limit.eq])
  return out
}

/** Checks each result's aggregated value (median, or most frequent value) against matching budgets. */
export const checkBudgets = (
  results: ReadonlyArray<CollectorResult>,
  budgets: ReadonlyArray<Budget>,
): ReadonlyArray<BudgetViolation> => {
  const violations: Array<BudgetViolation> = []
  for (const result of results) {
    for (const budget of budgets) {
      if (!matchesUrl(budget.url, result.url)) continue
      for (const [metric, limit] of Object.entries(budget.limits)) {
        const [collector, ...rest] = metric.split(".")
        if (collector !== result.collector) continue
        const value = result.metrics[rest.join(".")]
        if (value === undefined) continue
        const actual = representative(value)
        for (const [rule, expected] of violationsOf(limit, actual)) {
          violations.push({ url: result.url, pattern: budget.url, metric, actual, rule, expected })
        }
      }
    }
  }
  return violations
}
