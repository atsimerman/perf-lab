import type { PgClient } from "@effect/sql-pg"
import { type ErrorInfo, messageOf } from "@perf-lab/core"
import { Store } from "@perf-lab/store"
import { type Config, Console, Effect, Layer } from "effect"
import { Flag } from "effect/cli"
import type { SqlClient, SqlError } from "effect/sql"
import { color } from "./format.ts"

/** The Postgres connection the commands use: `PgLive` in production, a temp schema in tests. */
export type PgLayer = Layer.Layer<PgClient.PgClient | SqlClient.SqlClient, Config.ConfigError | SqlError.SqlError>

export const storeLayer = (pg: PgLayer) => Store.layer.pipe(Layer.provide(pg))

export const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDefault(false),
  Flag.withDescription("Print machine-readable JSON only"),
)

export const printJson = (value: unknown) => Console.log(JSON.stringify(value, null, 2))

const isTagged = (error: unknown): error is { readonly _tag: string; readonly message?: unknown } =>
  typeof error === "object" && error !== null && "_tag" in error && typeof error._tag === "string"

export const describeError = (error: unknown): ErrorInfo =>
  isTagged(error)
    ? { _tag: error._tag, message: typeof error.message === "string" ? error.message : messageOf(error) }
    : { _tag: "UnknownError", message: messageOf(error) }

/**
 * Prints a command's failure (JSON on stdout with `--json`, else red on stderr) and re-fails,
 * so the exit code is still derived from it. `ChecksFailed` is skipped: the command already
 * printed its regressions/violations as part of the normal output.
 */
export const reportErrors =
  (json: boolean) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    self.pipe(
      Effect.tapError((error) => {
        const info = describeError(error)
        if (info._tag === "ChecksFailed") return Effect.void
        return json ? printJson({ error: info }) : Console.error(`${color("red", info._tag)}: ${info.message}`)
      }),
    )
