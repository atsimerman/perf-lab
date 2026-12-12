import { randomUUID } from "node:crypto"
import { PgClient } from "@effect/sql-pg"
import { Effect, Layer, Redacted } from "effect"

/** Tests run inside the devcontainer, where DATABASE_URL points at the compose `db` service. */
const url = Redacted.make(process.env["DATABASE_URL"] ?? "postgres://perflab:perflab@db:5432/perflab")

const admin = (statement: string) =>
  Effect.gen(function* () {
    const sql = yield* PgClient.PgClient
    yield* sql.unsafe(statement)
  }).pipe(Effect.provide(PgClient.layer({ url })))

/**
 * A PgClient bound to a fresh schema (`search_path`), created when the layer is built and
 * dropped when it is released, so test runs never see each other's data or migrations.
 */
export const TestPg = Layer.unwrap(
  Effect.gen(function* () {
    const schema = `perf_lab_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`
    yield* Effect.acquireRelease(admin(`CREATE SCHEMA "${schema}"`), () =>
      admin(`DROP SCHEMA "${schema}" CASCADE`).pipe(Effect.orDie),
    )
    return PgClient.layer({ url, startupParameters: { search_path: schema } })
  }),
)
