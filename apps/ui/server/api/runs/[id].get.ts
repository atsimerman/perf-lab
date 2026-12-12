import { runDetail } from "@perf-lab/reports"
import { Effect } from "effect"
import { decodeRunId, defineEffectHandler } from "../../utils/effect"

/** GET /api/runs/:id: the run and its per-URL, per-collector results with raw samples. */
export default defineEffectHandler((event) => decodeRunId(getRouterParam(event, "id")).pipe(Effect.flatMap(runDetail)))
