import { Effect } from "effect"
import { SqlClient } from "effect/sql"

/** Plain SQL, one statement per entry (the driver runs one statement per query). */
export const statements: ReadonlyArray<string> = [
  `CREATE TABLE runs (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    label        text        NOT NULL,
    commit_sha   text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    finished_at  timestamptz,
    tool_version text        NOT NULL,
    user_agent   text        NOT NULL,
    config       jsonb       NOT NULL
  )`,
  `CREATE TABLE results (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id     bigint NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    url        text   NOT NULL,
    collector  text   NOT NULL,
    metrics    jsonb  NOT NULL DEFAULT '{}',
    samples    jsonb  NOT NULL DEFAULT '[]',
    error      text,
    UNIQUE (run_id, url, collector)
  )`,
  `CREATE INDEX results_run_id ON results (run_id)`,
  `CREATE INDEX runs_created_at ON runs (created_at DESC)`,
]

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  for (const statement of statements) yield* sql.unsafe(statement)
})
