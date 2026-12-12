import { listRuns } from "@perf-lab/reports"
import { Effect, Schema } from "effect"
import { Limit, decodeQuery, defineEffectHandler } from "../../utils/effect"

const Query = Schema.Struct({ limit: Schema.optionalKey(Limit) })

/** GET /api/runs?limit=50: most recent runs first, with URL and failure counts. */
export default defineEffectHandler((event) =>
  decodeQuery(Query, event).pipe(Effect.flatMap((query) => listRuns(query.limit ?? 50))),
)
