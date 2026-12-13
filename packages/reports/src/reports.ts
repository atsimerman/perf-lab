import { browserCollectorInfo } from "@perf-lab/browser/info"
import { builtinCollectors, higherIsBetterMetrics, neutralMetrics } from "@perf-lab/collectors"
import {
  type BudgetConfig,
  type BudgetViolation,
  type CollectorResult,
  type Comparison,
  InputError,
  RunNotFound,
  checkBudgets,
  compareRuns,
} from "@perf-lab/core"
import { type HistoryPoint, type RunInfo, Store } from "@perf-lab/store"
import { Effect, Option } from "effect"

/**
 * Read models shared by the CLI (`show`, `compare`) and the UI's server routes, so both
 * always agree. Every function needs only the `Store` service.
 */

/** Most recent runs first, with URL and failure counts. */
export const listRuns = (limit: number) => Store.use((store) => store.listRuns(limit))

export const getRun = Effect.fn("reports.getRun")(function* (runId: number) {
  const store = yield* Store
  const run = yield* store.getRun(runId)
  if (Option.isNone(run)) return yield* new RunNotFound({ runId, message: `run #${runId} not found` })
  return run.value
})

export interface RunDetail {
  readonly run: RunInfo
  readonly results: ReadonlyArray<CollectorResult>
}

export const runDetail = Effect.fn("reports.runDetail")(function* (runId: number) {
  const run = yield* getRun(runId)
  const results = yield* Store.use((store) => store.getResults(run.id))
  return { run, results } satisfies RunDetail
})

/** Metadata only: the browser collectors' implementations (Playwright, Lighthouse) are not loaded. */
const allCollectors = [...builtinCollectors, ...browserCollectorInfo]

export interface CompareOptions {
  readonly budgets: BudgetConfig
  /** Overrides the default regression threshold (%) of the budgets file. */
  readonly threshold: Option.Option<number>
}

export interface CompareReport {
  readonly runA: RunInfo
  readonly runB: RunInfo
  readonly comparison: Comparison
  /** Budgets checked against run B. */
  readonly budgetViolations: ReadonlyArray<BudgetViolation>
}

export const compareReport = Effect.fn("reports.compareReport")(function* (
  runIdA: number,
  runIdB: number,
  options: CompareOptions,
) {
  const [a, b] = yield* Effect.all([runDetail(runIdA), runDetail(runIdB)])
  const regression = Option.match(options.threshold, {
    onNone: () => options.budgets.regression,
    onSome: (pct) => ({ ...options.budgets.regression, default: { ...options.budgets.regression.default, pct } }),
  })
  const comparison = compareRuns(a.results, b.results, {
    regression,
    neutralMetrics: neutralMetrics(allCollectors),
    higherIsBetter: higherIsBetterMetrics(allCollectors),
  })
  return {
    runA: a.run,
    runB: b.run,
    comparison,
    budgetViolations: checkBudgets(b.results, options.budgets.budgets),
  } satisfies CompareReport
})

export interface Catalog {
  readonly urls: ReadonlyArray<string>
  readonly labels: ReadonlyArray<string>
  /** `collector.metric` names with numeric values (the ones a trend can plot). */
  readonly metrics: ReadonlyArray<string>
}

export const catalog = Effect.gen(function* () {
  const store = yield* Store
  const [urls, labels, metrics] = yield* Effect.all([store.listUrls, store.listLabels, store.listNumericMetrics], {
    concurrency: "unbounded",
  })
  return { urls, labels, metrics } satisfies Catalog
})

export interface TrendQuery {
  readonly url: string
  /** `collector.metric`, e.g. `html.ttfbMs`. */
  readonly metric: string
  readonly limit: number
}

export interface Trend {
  readonly url: string
  readonly metric: string
  /** Oldest first; one point per run that measured the metric. */
  readonly points: ReadonlyArray<HistoryPoint>
}

export const trend = Effect.fn("reports.trend")(function* (query: TrendQuery) {
  const dot = query.metric.indexOf(".")
  if (dot <= 0 || dot === query.metric.length - 1) {
    return yield* new InputError({ message: `metric must look like collector.metric, got "${query.metric}"` })
  }
  const points = yield* Store.use((store) =>
    store.metricHistory({
      url: query.url,
      collector: query.metric.slice(0, dot),
      metric: query.metric.slice(dot + 1),
      limit: query.limit,
    }),
  )
  return { url: query.url, metric: query.metric, points } satisfies Trend
})
