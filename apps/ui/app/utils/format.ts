export { formatAggregate, formatDelta, formatPct, formatValue } from "@perf-lab/core/format"

const dateTime = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
})

/** UTC on purpose: the server and the browser render the same text (no hydration mismatch). */
export const formatDate = (iso: string | null): string => (iso === null ? "-" : `${dateTime.format(new Date(iso))} UTC`)

export const formatDuration = (from: string, to: string | null): string => {
  if (to === null) return "unfinished"
  const seconds = (new Date(to).getTime() - new Date(from).getTime()) / 1000
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.round(seconds % 60)} s`
}

export const shortSha = (sha: string | null): string => (sha === null ? "" : sha.slice(0, 8))

/** The server's `{ _tag, message }` error body when present, else the fetch error's own message. */
export const errorMessage = (error: { readonly message: string; readonly data?: unknown }): string =>
  typeof error.data === "object" &&
  error.data !== null &&
  "message" in error.data &&
  typeof error.data.message === "string"
    ? error.data.message
    : error.message
