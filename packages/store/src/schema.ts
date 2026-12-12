import { Schema } from "effect"

const MetricValue = Schema.Union([Schema.Finite, Schema.String, Schema.Boolean])

export const AggregatedMetric = Schema.Union([
  Schema.Struct({
    median: Schema.Finite,
    min: Schema.Finite,
    max: Schema.Finite,
    p95: Schema.Finite,
    n: Schema.Finite,
  }),
  Schema.String,
  Schema.Boolean,
])

export const Sample = Schema.Struct({
  run: Schema.Finite,
  attempts: Schema.Finite,
  cache: Schema.String,
  ok: Schema.Boolean,
  error: Schema.optionalKey(Schema.Struct({ _tag: Schema.String, message: Schema.String })),
  metrics: Schema.Record(Schema.String, MetricValue),
})

/** Rows as returned by @effect/sql-pg: int8 → bigint, timestamptz → Date, jsonb → parsed JSON. */
export const RunRow = Schema.Struct({
  id: Schema.BigInt,
  label: Schema.String,
  commit_sha: Schema.NullOr(Schema.String),
  created_at: Schema.Date,
  finished_at: Schema.NullOr(Schema.Date),
  tool_version: Schema.String,
  user_agent: Schema.String,
  config: Schema.Unknown,
})

export const RunSummaryRow = Schema.Struct({
  ...RunRow.fields,
  urls: Schema.Finite,
  failures: Schema.Finite,
})

export const ResultRow = Schema.Struct({
  url: Schema.String,
  collector: Schema.String,
  metrics: Schema.Record(Schema.String, AggregatedMetric),
  samples: Schema.Array(Sample),
  error: Schema.NullOr(Schema.String),
})

export const HistoryRow = Schema.Struct({
  run_id: Schema.BigInt,
  label: Schema.String,
  commit_sha: Schema.NullOr(Schema.String),
  created_at: Schema.Date,
  value: Schema.NullOr(AggregatedMetric),
})
