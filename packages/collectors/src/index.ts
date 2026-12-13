import type { Collector, CollectorInfo } from "@perf-lab/core"
import { headers } from "./headers.ts"
import { html } from "./html.ts"
import { nuxt } from "./nuxt.ts"

export { headerMetrics, headers } from "./headers.ts"
export { html, htmlStructure, parseHtml } from "./html.ts"
export { nuxt, nuxtInline, payloadShape, payloadUrl } from "./nuxt.ts"

/**
 * The collector registry. To add a collector, create `src/<name>.ts` exporting a
 * `Collector` and append it here; `--collectors` and `compare` pick it up automatically.
 * These are the HTTP collectors (one shared request per run). The browser collectors live in
 * `@perf-lab/browser`, because they pull in Chromium tooling.
 */
export const builtinCollectors: ReadonlyArray<Collector> = [html, headers, nuxt]

const namespaced = (
  collectors: ReadonlyArray<CollectorInfo>,
  pick: (c: CollectorInfo) => ReadonlyArray<string> | undefined,
) => new Set(collectors.flatMap((c) => (pick(c) ?? []).map((m) => `${c.name}.${m}`)))

/** Namespaced metrics that have no better/worse direction (passed to `compareRuns`). */
export const neutralMetrics = (collectors: ReadonlyArray<CollectorInfo>): ReadonlySet<string> =>
  namespaced(collectors, (c) => c.neutralMetrics)

/** Namespaced metrics where higher is better (passed to `compareRuns`). */
export const higherIsBetterMetrics = (collectors: ReadonlyArray<CollectorInfo>): ReadonlySet<string> =>
  namespaced(collectors, (c) => c.higherIsBetter)
