import { PgClient, PgMigrator } from "@effect/sql-pg"
import { type CollectorResult, StoreError } from "@perf-lab/core"
import { Config, Context, Effect, Layer, Option, Schema } from "effect"
import { loader } from "./migrations/index.ts"
import { ResultRow, RunRow, RunSummaryRow } from "./schema.ts"

export interface NewRun {
  readonly label: string
  readonly commitSha: string | null
  readonly toolVersion: string
  readonly userAgent: string
  /** Stored as-is: redact secrets before passing it in. */
  readonly config: unknown
}

export interface RunInfo {
  readonly id: number
  readonly label: string
  readonly commitSha: string | null
  readonly createdAt: Date
  readonly finishedAt: Date | null
  readonly toolVersion: string
  readonly userAgent: string
  readonly config: unknown
}

export interface RunSummary extends RunInfo {
  readonly urls: number
  readonly failures: number
}

export interface StoreShape {
  readonly createRun: (run: NewRun) => Effect.Effect<number, StoreError>
  readonly finishRun: (runId: number) => Effect.Effect<void, StoreError>
  readonly saveResults: (runId: number, results: ReadonlyArray<CollectorResult>) => Effect.Effect<void, StoreError>
  readonly listRuns: (limit: number) => Effect.Effect<ReadonlyArray<RunSummary>, StoreError>
  readonly getRun: (runId: number) => Effect.Effect<Option.Option<RunInfo>, StoreError>
  readonly getResults: (runId: number) => Effect.Effect<ReadonlyArray<CollectorResult>, StoreError>
}

const storeError = (operation: string) => (cause: { readonly message: string }) =>
  new StoreError({ operation, message: cause.message, cause })

const toRunInfo = (row: typeof RunRow.Type): RunInfo => ({
  id: Number(row.id),
  label: row.label,
  commitSha: row.commit_sha,
  createdAt: row.created_at,
  finishedAt: row.finished_at,
  toolVersion: row.tool_version,
  userAgent: row.user_agent,
  config: row.config,
})

/** Applies pending migrations; returns the ones applied now as `[id, name]`. */
export const migrate = PgMigrator.run({ loader }).pipe(Effect.mapError(storeError("migrate")))

const make = Effect.gen(function* () {
  yield* migrate
  const sql = yield* PgClient.PgClient

  const createRun = Effect.fn("Store.createRun")(
    function* (run: NewRun) {
      const rows = yield* sql`
      INSERT INTO runs (label, commit_sha, tool_version, user_agent, config)
      VALUES (${run.label}, ${run.commitSha}, ${run.toolVersion}, ${run.userAgent}, ${sql.json(run.config)})
      RETURNING id`
      const [row] = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.BigInt })))(rows)
      return Number(row?.id)
    },
    Effect.mapError(storeError("createRun")),
  )

  const finishRun = (runId: number) =>
    sql`UPDATE runs SET finished_at = now() WHERE id = ${runId}`.pipe(
      Effect.asVoid,
      Effect.mapError(storeError("finishRun")),
    )

  const saveResults = (runId: number, results: ReadonlyArray<CollectorResult>) =>
    Effect.forEach(
      results,
      (r) => sql`
        INSERT INTO results (run_id, url, collector, metrics, samples, error)
        VALUES (${runId}, ${r.url}, ${r.collector}, ${sql.json(r.metrics)}, ${sql.json(r.samples)}, ${r.error})
        ON CONFLICT (run_id, url, collector) DO UPDATE
          SET metrics = EXCLUDED.metrics, samples = EXCLUDED.samples, error = EXCLUDED.error`,
      { discard: true },
    ).pipe(sql.withTransaction, Effect.mapError(storeError("saveResults")))

  const listRuns = Effect.fn("Store.listRuns")(
    function* (limit: number) {
      const rows = yield* sql`
      SELECT r.*,
             count(DISTINCT res.url)::int AS urls,
             (count(*) FILTER (WHERE res.error IS NOT NULL))::int AS failures
      FROM runs r LEFT JOIN results res ON res.run_id = r.id
      GROUP BY r.id
      ORDER BY r.id DESC
      LIMIT ${limit}`
      const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(RunSummaryRow))(rows)
      return decoded.map((row): RunSummary => ({ ...toRunInfo(row), urls: row.urls, failures: row.failures }))
    },
    Effect.mapError(storeError("listRuns")),
  )

  const getRun = Effect.fn("Store.getRun")(
    function* (runId: number) {
      const rows = yield* sql`SELECT * FROM runs WHERE id = ${runId}`
      const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(RunRow))(rows)
      return Option.map(Option.fromNullishOr(decoded[0]), toRunInfo)
    },
    Effect.mapError(storeError("getRun")),
  )

  const getResults = Effect.fn("Store.getResults")(
    function* (runId: number) {
      const rows = yield* sql`
      SELECT url, collector, metrics, samples, error FROM results
      WHERE run_id = ${runId} ORDER BY id`
      return yield* Schema.decodeUnknownEffect(Schema.Array(ResultRow))(rows)
    },
    Effect.mapError(storeError("getResults")),
  )

  return { createRun, finishRun, saveResults, listRuns, getRun, getResults } satisfies StoreShape
})

/** Run history in Postgres. Building the layer applies pending migrations first. */
export class Store extends Context.Service<Store, StoreShape>()("perf-lab/Store") {
  static readonly layer = Layer.effect(Store, make)
}

/**
 * Postgres connection from `DATABASE_URL` (read as a redacted secret, never logged).
 * Fails with ConfigError (variable missing) or SqlError (cannot connect).
 */
export const PgLive = PgClient.layerConfig({ url: Config.Redacted("DATABASE_URL") })
