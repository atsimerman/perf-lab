import type { RegressionConfig, RegressionThreshold } from "./budgets.ts"
import { urlKey } from "./glob.ts"
import { type CollectorResult, type MetricValue, representative } from "./types.ts"

export type DiffStatus = "regression" | "improvement" | "unchanged" | "changed" | "added" | "removed"

export interface MetricDiff {
  /** Namespaced, e.g. `html.brotliBytes`. */
  readonly metric: string
  readonly a: MetricValue | null
  readonly b: MetricValue | null
  readonly delta: number | null
  /** null when A is 0 (percentage undefined) or the values are not numeric. */
  readonly deltaPct: number | null
  readonly status: DiffStatus
}

export interface UrlDiff {
  readonly key: string
  readonly urlA: string
  readonly urlB: string
  readonly metrics: ReadonlyArray<MetricDiff>
}

export interface Comparison {
  readonly urls: ReadonlyArray<UrlDiff>
  readonly onlyInA: ReadonlyArray<string>
  readonly onlyInB: ReadonlyArray<string>
  readonly regressions: number
  readonly improvements: number
}

export interface CompareOptions {
  readonly regression: RegressionConfig
  /** Namespaced metrics without a better/worse direction (from the collectors). */
  readonly neutralMetrics?: ReadonlySet<string> | undefined
  /** Namespaced metrics where higher is better (from the collectors). */
  readonly higherIsBetter?: ReadonlySet<string> | undefined
}

const thresholdFor = (config: RegressionConfig, metric: string): RegressionThreshold => ({
  ...config.default,
  ...config.metrics[metric],
})

/** Lower is better unless `higherIsBetter`; thresholds apply to the size of the change either way. */
export const classify = (
  a: number,
  b: number,
  threshold: RegressionThreshold,
  higherIsBetter = false,
): { readonly delta: number; readonly deltaPct: number | null; readonly status: DiffStatus } => {
  const delta = b - a
  const deltaPct = a === 0 ? null : (delta / Math.abs(a)) * 100
  // With A = 0 there is no meaningful percentage, so only the absolute threshold decides.
  const pctExceeded = (sign: 1 | -1) => deltaPct === null || sign * deltaPct > threshold.pct
  const [up, down]: [DiffStatus, DiffStatus] = higherIsBetter
    ? ["improvement", "regression"]
    : ["regression", "improvement"]
  if (delta !== 0 && delta > threshold.abs && pctExceeded(1)) return { delta, deltaPct, status: up }
  if (delta !== 0 && -delta > threshold.abs && pctExceeded(-1)) return { delta, deltaPct, status: down }
  return { delta, deltaPct, status: "unchanged" }
}

const diffMetric = (
  metric: string,
  a: MetricValue | undefined,
  b: MetricValue | undefined,
  options: CompareOptions,
): MetricDiff => {
  if (a === undefined || b === undefined) {
    return {
      metric,
      a: a ?? null,
      b: b ?? null,
      delta: null,
      deltaPct: null,
      status: a === undefined ? "added" : "removed",
    }
  }
  if (typeof a === "number" && typeof b === "number") {
    if (options.neutralMetrics?.has(metric)) {
      return { metric, a, b, delta: b - a, deltaPct: null, status: a === b ? "unchanged" : "changed" }
    }
    const higherIsBetter = options.higherIsBetter?.has(metric) ?? false
    return { metric, a, b, ...classify(a, b, thresholdFor(options.regression, metric), higherIsBetter) }
  }
  return { metric, a, b, delta: null, deltaPct: null, status: a === b ? "unchanged" : "changed" }
}

/** Flattens one run's results into `key -> { url, metrics }` with namespaced metric names. */
const indexRun = (results: ReadonlyArray<CollectorResult>) => {
  const keyCounts = new Map<string, Set<string>>()
  for (const r of results) keyCounts.set(urlKey(r.url), (keyCounts.get(urlKey(r.url)) ?? new Set()).add(r.url))
  const index = new Map<string, { url: string; metrics: Map<string, MetricValue> }>()
  for (const r of results) {
    // Same path on two hosts within one run: fall back to the full URL to keep them apart.
    const key = (keyCounts.get(urlKey(r.url))?.size ?? 0) > 1 ? r.url : urlKey(r.url)
    const entry = index.get(key) ?? { url: r.url, metrics: new Map<string, MetricValue>() }
    for (const [name, value] of Object.entries(r.metrics))
      entry.metrics.set(`${r.collector}.${name}`, representative(value))
    index.set(key, entry)
  }
  return index
}

/** Per-URL, per-metric diff of run B against run A. URLs are matched by path + query. */
export const compareRuns = (
  runA: ReadonlyArray<CollectorResult>,
  runB: ReadonlyArray<CollectorResult>,
  options: CompareOptions,
): Comparison => {
  const a = indexRun(runA)
  const b = indexRun(runB)
  const urls: Array<UrlDiff> = []
  let regressions = 0
  let improvements = 0
  for (const [key, entryA] of a) {
    const entryB = b.get(key)
    if (!entryB) continue
    const names = [...new Set([...entryA.metrics.keys(), ...entryB.metrics.keys()])].toSorted()
    const metrics = names.map((name) => diffMetric(name, entryA.metrics.get(name), entryB.metrics.get(name), options))
    regressions += metrics.filter((m) => m.status === "regression").length
    improvements += metrics.filter((m) => m.status === "improvement").length
    urls.push({ key, urlA: entryA.url, urlB: entryB.url, metrics })
  }
  return {
    urls,
    onlyInA: [...a.entries()].filter(([key]) => !b.has(key)).map(([, e]) => e.url),
    onlyInB: [...b.entries()].filter(([key]) => !a.has(key)).map(([, e]) => e.url),
    regressions,
    improvements,
  }
}
