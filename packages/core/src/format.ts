/**
 * Unit-aware value formatting shared by the CLI and the UI. Pure and free of Node imports,
 * so it is also exported as `@perf-lab/core/format` for browser bundles.
 */
import { type AggregatedMetric, type MetricValue, isNumericAggregate } from "./types.ts"

const group = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 })

export const formatBytes = (bytes: number): string =>
  Math.abs(bytes) < 1000 ? `${group.format(bytes)} B` : `${group.format(bytes / 1000)} kB`

const shift = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 })

/** Unit-aware rendering based on the metric name: `*Bytes`, `*Ms` and `cls` (layout shift score). */
export const formatValue = (metric: string, value: MetricValue | null | undefined): string => {
  if (value === null || value === undefined) return "-"
  if (typeof value !== "number") return value === "" ? '""' : String(value)
  if (metric.endsWith("Bytes")) return formatBytes(value)
  if (metric.endsWith("Ms")) return `${group.format(value)} ms`
  if (metric === "cls" || metric.endsWith(".cls")) return shift.format(value)
  return group.format(value)
}

export const formatDelta = (metric: string, delta: number | null): string => {
  if (delta === null) return ""
  const sign = delta > 0 ? "+" : delta < 0 ? "-" : "±"
  return `${sign}${formatValue(metric, Math.abs(delta))}`
}

export const formatPct = (pct: number | null): string => (pct === null ? "" : `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`)

export const formatAggregate = (metric: string, value: AggregatedMetric): string =>
  isNumericAggregate(value)
    ? value.min === value.max
      ? formatValue(metric, value.median)
      : `${formatValue(metric, value.median)} (${formatValue(metric, value.min)}–${formatValue(metric, value.max)})`
    : formatValue(metric, value)
