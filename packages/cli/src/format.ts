import { styleText } from "node:util"

export { formatAggregate, formatBytes, formatDelta, formatPct, formatValue } from "@perf-lab/core/format"

type Color = "red" | "green" | "yellow" | "dim" | "bold" | "cyan"

/** Colors only when stdout is a TTY and NO_COLOR is unset (styleText checks the stream). */
export const color = (format: Color, text: string): string => styleText(format, text)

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
