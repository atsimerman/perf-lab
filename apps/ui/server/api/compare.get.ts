import { compareReport, loadBudgets } from "@perf-lab/reports"
import { Effect, Option, Schema } from "effect"
import { RunId, decodeQuery, defineEffectHandler } from "../utils/effect"

const Query = Schema.Struct({
  a: RunId,
  b: RunId,
  threshold: Schema.optionalKey(Schema.FiniteFromString.check(Schema.isGreaterThanOrEqualTo(0))),
})

/**
 * GET /api/compare?a=1&b=2[&threshold=5]: run B against baseline A, same rules as the CLI.
 * Budgets come from runtimeConfig.budgetsFile (the repo's perf-budgets.json) when it exists.
 */
export default defineEffectHandler((event) =>
  Effect.gen(function* () {
    const query = yield* decodeQuery(Query, event)
    const budgets = yield* loadBudgets(Option.none(), useRuntimeConfig(event).budgetsFile)
    return yield* compareReport(query.a, query.b, {
      budgets,
      threshold: Option.fromNullishOr(query.threshold),
    })
  }),
)
