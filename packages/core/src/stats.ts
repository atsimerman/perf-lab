import type { AggregatedMetric, MetricValue, NumericAggregate, Sample } from "./types.ts"

const sorted = (values: ReadonlyArray<number>): ReadonlyArray<number> => values.toSorted((a, b) => a - b)

export const median = (values: ReadonlyArray<number>): number => {
  const s = sorted(values)
  if (s.length === 0) return Number.NaN
  const mid = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? (s[mid] ?? Number.NaN) : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2
}

/** Nearest-rank percentile: the smallest value with at least p% of samples at or below it. */
export const percentile = (values: ReadonlyArray<number>, p: number): number => {
  const s = sorted(values)
  if (s.length === 0) return Number.NaN
  const rank = Math.max(1, Math.ceil((p / 100) * s.length))
  return s[Math.min(rank, s.length) - 1] ?? Number.NaN
}

export const summarize = (values: ReadonlyArray<number>): NumericAggregate => ({
  median: median(values),
  min: Math.min(...values),
  max: Math.max(...values),
  p95: percentile(values, 95),
  n: values.length,
})

/** Most frequent value; ties resolve to the value seen first. */
export const mode = <A>(values: ReadonlyArray<A>): A | undefined => {
  const counts = new Map<A, number>()
  let best: A | undefined
  let bestCount = 0
  for (const value of values) {
    const count = (counts.get(value) ?? 0) + 1
    counts.set(value, count)
    if (count > bestCount) {
      best = value
      bestCount = count
    }
  }
  return best
}

/** Aggregates the metrics of all successful samples, key by key. */
export const aggregate = (samples: ReadonlyArray<Sample>): Record<string, AggregatedMetric> => {
  const byKey = new Map<string, Array<MetricValue>>()
  for (const sample of samples) {
    if (!sample.ok) continue
    for (const [key, value] of Object.entries(sample.metrics)) {
      const list = byKey.get(key) ?? []
      list.push(value)
      byKey.set(key, list)
    }
  }
  const result: Record<string, AggregatedMetric> = {}
  for (const [key, values] of byKey) {
    const numbers = values.filter((v): v is number => typeof v === "number")
    if (numbers.length === values.length) {
      result[key] = summarize(numbers)
    } else {
      const m = mode(values.filter((v): v is string | boolean => typeof v !== "number"))
      if (m !== undefined) result[key] = m
    }
  }
  return result
}
