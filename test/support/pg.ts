import { randomUUID } from "node:crypto"
import { PgClient } from "@effect/sql-pg"
import { Effect, Layer, Redacted } from "effect"

/** Tests run inside the devcontainer, where DATABASE_URL points at the compose `db` service. */
export const databaseUrl = process.env["DATABASE_URL"] ?? "postgres://perflab:perflab@db:5432/perflab"
const url = Redacted.make(databaseUrl)

const admin = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* PgClient.PgClient
    yield* sql.unsafe(statement)
  }).pipe(Effect.provide(PgClient.layer({ url })))

/** A fresh schema, created now and dropped (with everything in it) when the scope closes. */
export const tempSchema = Effect.gen(function* () {
  const schema = `perf_lab_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`
  yield* Effect.acquireRelease(admin(`CREATE SCHEMA "${schema}"`), () =>
    admin(`DROP SCHEMA "${schema}" CASCADE`).pipe(Effect.orDie),
  )
  return schema
})

/** A PgClient bound to `schema` through `search_path`. */
export const pgForSchema = (schema: string) => PgClient.layer({ url, startupParameters: { search_path: schema } })

/**
 * A PgClient bound to a fresh schema, created when the layer is built and dropped when it is
 * released, so test runs never see each other's data or migrations.
 */
export const TestPg = Layer.unwrap(Effect.map(tempSchema, pgForSchema))
