import { readFileSync } from "node:fs"
import type { PageResponse, RunContext } from "@perf-lab/core"
import { Effect } from "effect"

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")

export const nuxtPageHtml = fixture("nuxt-page.html")
export const fastlyMiss = JSON.parse(fixture("fastly-miss.json")) as Record<string, string>
export const fastlyHit = JSON.parse(fixture("fastly-hit.json")) as Record<string, string>

export const page = (overrides: Partial<PageResponse> & { readonly html?: string } = {}): PageResponse => {
  const { html, ...rest } = overrides
  const body = new TextEncoder().encode(html ?? nuxtPageHtml)
  return {
    url: "https://shop.test/de",
    status: 200,
    headers: fastlyMiss,
    body,
    transferBytes: 1234,
    httpVersion: "2",
    timing: { ttfbMs: 42, totalMs: 50 },
    ...rest,
  }
}

/** RunContext for collectors that never issue extra requests (html, headers). */
export const context = (current: PageResponse): RunContext => ({
  page: current,
  runIndex: 1,
  label: "test",
  fetch: () => Effect.die("this collector must not fetch"),
})
