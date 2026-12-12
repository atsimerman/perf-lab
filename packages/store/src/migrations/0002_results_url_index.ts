import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/** Metric history looks results up by URL and collector across runs (UI trends). */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql.unsafe(`CREATE INDEX results_url_collector ON results (url, collector)`)
})
