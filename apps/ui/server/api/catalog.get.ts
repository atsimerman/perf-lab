import { catalog } from "@perf-lab/reports"
import { defineEffectHandler } from "../utils/effect"

/** GET /api/catalog: the URLs, labels and numeric metrics the trends filters offer. */
export default defineEffectHandler(() => catalog)
