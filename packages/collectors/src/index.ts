import type { Collector } from "@perf-lab/core"
import { headers } from "./headers.ts"
import { html } from "./html.ts"
import { nuxt } from "./nuxt.ts"

export { headerMetrics, headers } from "./headers.ts"
export { html, htmlStructure, parseHtml } from "./html.ts"
export { nuxt, nuxtInline, payloadShape, payloadUrl } from "./nuxt.ts"

/**
 * The collector registry. To add a collector, create `src/<name>.ts` exporting a
 * `Collector` and append it here; `--collectors` and `compare` pick it up automatically.
 */
export const builtinCollectors: ReadonlyArray<Collector> = [html, headers, nuxt]

/** Namespaced metrics that have no better/worse direction (passed to `compareRuns`). */
export const neutralMetrics = (collectors: ReadonlyArray<Collector>): ReadonlySet<string> =>
  new Set(collectors.flatMap((c) => (c.neutralMetrics ?? []).map((m) => `${c.name}.${m}`)))
