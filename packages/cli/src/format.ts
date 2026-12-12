import { styleText } from "node:util"
import type { AggregatedMetric, MetricValue } from "@perf-lab/core"
import { isNumericAggregate } from "@perf-lab/core"

type Color = "red" | "green" | "yellow" | "dim" | "bold" | "cyan"

/** Colors only when stdout is a TTY and NO_COLOR is unset (styleText checks the stream). */
export const color = (format: Color, text: string): string => styleText(format, text)

const group = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 })

export const formatBytes = (bytes: number): string =>
  Math.abs(bytes) < 1000 ? `${group.format(bytes)} B` : `${group.format(bytes / 1000)} kB`

/** Unit-aware rendering based on the metric name: `*Bytes` and `*Ms`. */
export const formatValue = (metric: string, value: MetricValue | null | undefined): string => {
  if (value === null || value === undefined) return "-"
  if (typeof value !== "number") return value === "" ? '""' : String(value)
  if (metric.endsWith("Bytes")) return formatBytes(value)
  if (metric.endsWith("Ms")) return `${group.format(value)} ms`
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

export const formatDate = (date: Date): string => date.toISOString().replace("T", " ").slice(0, 19)

export interface Column {
  readonly header: string
  readonly align?: "left" | "right" | undefined
}

const cellText = (cell: string | { readonly text: string }) => (typeof cell === "string" ? cell : cell.text)

/**
 * Plain-text table. Cells may carry a color, applied after padding so ANSI codes
 * never break the alignment.
 */
export const table = (
  columns: ReadonlyArray<Column>,
  rows: ReadonlyArray<ReadonlyArray<string | { readonly text: string; readonly color: Color }>>,
  indent = "",
): string => {
  const widths = columns.map((c, i) => Math.max(c.header.length, ...rows.map((r) => cellText(r[i] ?? "").length)))
  const pad = (value: string, i: number) =>
    columns[i]?.align === "right" ? value.padStart(widths[i] ?? 0) : value.padEnd(widths[i] ?? 0)
  const header = indent + columns.map((c, i) => color("dim", pad(c.header, i))).join("  ")
  const body = rows.map(
    (row) =>
      indent +
      row
        .map((cell, i) => (typeof cell === "string" ? pad(cell, i) : color(cell.color, pad(cell.text, i))))
        .join("  ")
        .trimEnd(),
  )
  return [header.trimEnd(), ...body].join("\n")
}
