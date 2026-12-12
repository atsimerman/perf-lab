import { NodeServices } from "@effect/platform-node"
import { InputError, describeError } from "@perf-lab/core"
import { PgLive, Store } from "@perf-lab/store"
import { Cause, Effect, Exit, Layer, ManagedRuntime, Option, Schema } from "effect"

const MainLayer = Layer.provideMerge(Store.layer, Layer.mergeAll(PgLive, NodeServices.layer))

type Services = Layer.Success<typeof MainLayer>

/**
 * One runtime per server process: one Postgres pool, migrations applied once (on the first
 * request, when the layer is built), disposed by the `close` hook in plugins/effect-runtime.ts.
 *
 * A ManagedRuntime keeps a failed layer build forever, so a database that is down on the first
 * request would mean 503 until a restart. A failed build therefore discards the runtime, and the
 * next request builds a fresh one.
 */
let current = ManagedRuntime.make(MainLayer)

const run = async <A, E>(effect: Effect.Effect<A, E, Services>) => {
  const runtime = current
  const built = await Effect.runPromiseExit(runtime.contextEffect)
  if (Exit.isFailure(built)) {
    if (current === runtime) {
      current = ManagedRuntime.make(MainLayer)
      void runtime.dispose()
    }
    return Exit.failCause(built.cause)
  }
  return runtime.runPromiseExit(effect)
}

export const disposeRuntime = () => current.dispose()

type Event = Parameters<EventHandler>[0]

/** Tagged failures → HTTP status. Anything unknown or a defect is a 500. */
const statusByTag: Readonly<Record<string, number>> = {
  InputError: 400,
  RunNotFound: 404,
  BudgetConfigError: 500,
  StoreError: 503,
  SqlError: 503,
  ConfigError: 503,
}

const toHttpError = (cause: Cause.Cause<unknown>) => {
  const failure = Cause.findErrorOption(cause)
  if (Option.isNone(failure)) {
    // A defect or an interruption: log it, answer without internals.
    console.error(Cause.pretty(cause))
    return createError({ statusCode: 500, statusMessage: "Internal error" })
  }
  const info = describeError(failure.value)
  return createError({
    statusCode: statusByTag[info._tag] ?? 500,
    statusMessage: info._tag,
    message: info.message,
    data: info,
  })
}

/**
 * An h3 handler whose body is an Effect run on the shared runtime. Successes become the
 * response body (typed for `useFetch`); failures become an h3 error with `{ _tag, message }`
 * as data. Throwing is how h3 reports errors, so this boundary is the only place that does.
 */
export const defineEffectHandler = <A, E>(handler: (event: Event) => Effect.Effect<A, E, Services>) =>
  defineEventHandler(async (event): Promise<A> => {
    const exit = await run(handler(event))
    if (Exit.isSuccess(exit)) return exit.value
    throw toHttpError(exit.cause)
  })

const toInputError = (error: { readonly message: string }) => new InputError({ message: error.message })

/** Decodes the query string; any mismatch is an `InputError` (400). */
export const decodeQuery = <S extends Schema.Decoder<unknown>>(schema: S, event: Event) =>
  Schema.decodeUnknownEffect(schema)(getQuery(event)).pipe(Effect.mapError(toInputError))

/** A run id from the path or query string: a positive integer. */
export const RunId = Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThan(0))

export const decodeRunId = (value: unknown) =>
  Schema.decodeUnknownEffect(RunId)(value).pipe(Effect.mapError(toInputError))

/** `?limit=` for lists: 1–500. */
export const Limit = Schema.FiniteFromString.check(
  Schema.isInt(),
  Schema.isGreaterThan(0),
  Schema.isLessThanOrEqualTo(500),
)
