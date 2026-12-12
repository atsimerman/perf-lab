import { trend } from "@perf-lab/reports"
import { Effect, Schema } from "effect"
import { Limit, decodeQuery, defineEffectHandler } from "../utils/effect"

const Query = Schema.Struct({
  url: Schema.NonEmptyString,
  metric: Schema.NonEmptyString,
  limit: Schema.optionalKey(Limit),
})

/** GET /api/trend?url=…&metric=html.ttfbMs[&limit=100]: one metric of one URL across runs. */
export default defineEffectHandler((event) =>
  decodeQuery(Query, event).pipe(
    Effect.flatMap((query) => trend({ url: query.url, metric: query.metric, limit: query.limit ?? 100 })),
  ),
)
