import type { Effect } from "effect"
import type { CollectorError, ErrorInfo, FetchError, TimeoutError } from "./errors.ts"

export type MetricValue = number | string | boolean
export type Metrics = Readonly<Record<string, MetricValue>>

/** One HTTP response as measured by the runner. Shared by all collectors of a run. */
export interface PageResponse {
  readonly url: string
  readonly status: number
  /** Lower-cased names; repeated headers joined with ", ". */
  readonly headers: Readonly<Record<string, string>>
  /** Decompressed body. */
  readonly body: Uint8Array
  /** Body bytes as sent over the wire (still content-encoded). */
  readonly transferBytes: number
  readonly httpVersion: "1.1" | "2" | "unknown"
  readonly timing: {
    /** Request start until response headers arrived. */
    readonly ttfbMs: number
    /** Request start until the last body byte arrived. */
    readonly totalMs: number
  }
}

export interface FetchInit {
  readonly headers?: Readonly<Record<string, string>> | undefined
}

export interface RunContext {
  readonly page: PageResponse
  readonly runIndex: number
  readonly label: string
  /** Extra request through the same fetcher, timeouts and retries as the page itself. */
  readonly fetch: (url: string, init?: FetchInit) => Effect.Effect<PageResponse, FetchError | TimeoutError>
}

/** What `compare` needs to know about a collector, without its implementation. */
export interface CollectorInfo {
  readonly name: string
  /**
   * Numeric metrics without a "better" direction (e.g. HTTP status, cache age).
   * `compare` reports them as changed instead of regression/improvement.
   */
  readonly neutralMetrics?: ReadonlyArray<string> | undefined
  /** Numeric metrics where a higher value is better (e.g. Lighthouse scores). Lower wins otherwise. */
  readonly higherIsBetter?: ReadonlyArray<string> | undefined
}

/**
 * Computes metrics for one URL and run. `R` lists the services the collector needs beyond
 * the run context (browser collectors need a browser); the runner passes it through.
 */
export interface Collector<R = never> extends CollectorInfo {
  readonly collect: (url: string, ctx: RunContext) => Effect.Effect<Metrics, CollectorError, R>
}

export interface NumericAggregate {
  readonly median: number
  readonly min: number
  readonly max: number
  readonly p95: number
  readonly n: number
}

/** Numbers are aggregated; strings and booleans keep their most frequent value. */
export type AggregatedMetric = NumericAggregate | string | boolean

export interface Sample {
  readonly run: number
  readonly attempts: number
  /** Raw `x-cache` header of this run (Fastly HIT/MISS; `cf-cache-status` etc. as fallback), "" when absent. */
  readonly cache: string
  readonly ok: boolean
  readonly error?: ErrorInfo | undefined
  readonly metrics: Metrics
}

/** Result of one collector for one URL across all runs. */
export interface CollectorResult {
  readonly url: string
  readonly collector: string
  readonly metrics: Readonly<Record<string, AggregatedMetric>>
  readonly samples: ReadonlyArray<Sample>
  /** Set when no run succeeded. */
  readonly error: string | null
}

export const isNumericAggregate = (value: AggregatedMetric | undefined): value is NumericAggregate =>
  typeof value === "object" && value !== null

/** The representative value of an aggregate: the median for numbers, else the value. */
export const representative = (value: AggregatedMetric): MetricValue =>
  isNumericAggregate(value) ? value.median : value
