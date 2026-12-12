import { Data } from "effect"

/** A request could not be completed: network failure, bad encoding, or a retryable 5xx. */
export class FetchError extends Data.TaggedError("FetchError")<{
  readonly url: string
  readonly message: string
  readonly status?: number | undefined
  readonly cause?: unknown
}> {}

/** A request did not finish within the configured timeout. */
export class TimeoutError extends Data.TaggedError("TimeoutError")<{
  readonly url: string
  readonly timeoutMs: number
  readonly message: string
}> {}

/** A collector failed to compute its metrics for one run. Recorded, never propagated. */
export class CollectorError extends Data.TaggedError("CollectorError")<{
  readonly collector: string
  readonly url: string
  readonly message: string
  readonly cause?: unknown
}> {}

/** Any database failure (connection, query, migration). Fatal for the command. */
export class StoreError extends Data.TaggedError("StoreError")<{
  readonly operation: string
  readonly message: string
  readonly cause?: unknown
}> {}

/** perf-budgets.json is missing, unreadable or does not match the schema. */
export class BudgetConfigError extends Data.TaggedError("BudgetConfigError")<{
  readonly path: string
  readonly message: string
}> {}

/** Invalid command input that the CLI parser cannot catch (e.g. an empty URL list). */
export class InputError extends Data.TaggedError("InputError")<{
  readonly message: string
}> {}

/** A run id that is not in the database (CLI `show`/`compare`, UI routes → 404). */
export class RunNotFound extends Data.TaggedError("RunNotFound")<{
  readonly runId: number
  readonly message: string
}> {}

/** Budgets were exceeded or regressions were found. Drives exit code 1. */
export class ChecksFailed extends Data.TaggedError("ChecksFailed")<{
  readonly regressions: number
  readonly budgetViolations: number
  readonly message: string
}> {}

/** Serializable error summary stored in samples and printed by `--json`. */
export interface ErrorInfo {
  readonly _tag: string
  readonly message: string
}

export const toErrorInfo = (error: { readonly _tag: string; readonly message: string }): ErrorInfo => ({
  _tag: error._tag,
  message: error.message,
})

/** Best-effort message for an unknown thrown value (used when wrapping foreign code). */
export const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : typeof cause === "string" ? cause : String(cause)

const isTagged = (error: unknown): error is { readonly _tag: string; readonly message?: unknown } =>
  typeof error === "object" && error !== null && "_tag" in error && typeof error._tag === "string"

/** `_tag` + message of any failure, for JSON output and HTTP error bodies. */
export const describeError = (error: unknown): ErrorInfo =>
  isTagged(error)
    ? { _tag: error._tag, message: typeof error.message === "string" ? error.message : messageOf(error) }
    : { _tag: "UnknownError", message: messageOf(error) }
