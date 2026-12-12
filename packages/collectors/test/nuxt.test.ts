import { nuxt, nuxtInline, parseHtml, payloadShape, payloadUrl } from "@perf-lab/collectors"
import { FetchError, PageFetcher, type PageResponse, measureUrl } from "@perf-lab/core"
import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect } from "effect"
import { nuxtPageHtml, page } from "./fixtures.ts"

const PAGE_URL = "https://shop.test/de"
const PAYLOAD_URL = "https://shop.test/de/_payload.json?4f2c"

/** Measures the fixture page through the runner with a stub PageFetcher (no network). */
const measure = (routes: Readonly<Record<string, () => Effect.Effect<PageResponse, FetchError>>>) => {
  const requested: Array<string> = []
  const fetcher = PageFetcher.stub((url) =>
    Effect.suspend(() => {
      requested.push(url)
      const route = routes[url]
      return route ? route() : Effect.succeed(page({ url, status: 404, html: "not found", headers: {} }))
    }),
  )
  return measureUrl(
    PAGE_URL,
    { urls: [PAGE_URL], runs: 1, concurrency: 1, label: "t", warmup: false, timeout: Duration.seconds(5), retries: 0 },
    [nuxt],
  ).pipe(
    Effect.provide(fetcher),
    Effect.map(([result]) => ({ result, requested })),
  )
}

describe("nuxt collector", () => {
  it("reads __NUXT_DATA__ and resolves the devalue payload through reactive wrappers", () => {
    const data = /id="__NUXT_DATA__">([^<]*)</.exec(nuxtPageHtml)?.[1] ?? ""
    expect(payloadShape(data)).toEqual({ entries: 11, dataKeys: 2 })
    expect(payloadShape("not json")).toEqual({ entries: 0, dataKeys: 0 })
    const { metrics } = nuxtInline(parseHtml(nuxtPageHtml))
    expect(metrics).toMatchObject({
      nuxtDataBytes: Buffer.byteLength(data),
      payloadEntries: 11,
      payloadDataKeys: 2,
      nuxtConfigPresent: true,
    })
    expect(metrics.nuxtConfigBytes).toBeGreaterThan(50)
  })

  it("finds the referenced _payload.json, else falls back to the Nuxt convention", () => {
    expect(payloadUrl(parseHtml(nuxtPageHtml), PAGE_URL)).toBe(PAYLOAD_URL)
    expect(payloadUrl(parseHtml("<html></html>"), "https://shop.test/de/damen/?x=1")).toBe(
      "https://shop.test/de/damen/_payload.json",
    )
    expect(payloadUrl(parseHtml("<html></html>"), "https://shop.test/")).toBe("https://shop.test/_payload.json")
  })

  it.effect("measures an existing _payload.json", () =>
    Effect.gen(function* () {
      const json = JSON.stringify([{ data: 1 }, { a: 2 }, "x"])
      const { result, requested } = yield* measure({
        [PAGE_URL]: () => Effect.succeed(page({ url: PAGE_URL })),
        [PAYLOAD_URL]: () =>
          Effect.succeed(page({ url: PAYLOAD_URL, html: json, headers: { "content-type": "application/json" } })),
      })
      expect(requested).toEqual([PAGE_URL, PAYLOAD_URL])
      expect(result?.error).toBeNull()
      expect(result?.metrics["payloadJsonExists"]).toBe(true)
      expect(result?.metrics["payloadJsonBytes"]).toMatchObject({ median: Buffer.byteLength(json) })
      expect(result?.metrics["nuxtDataBrotliBytes"]).toMatchObject({ median: expect.any(Number) })
    }),
  )

  it.effect("treats a 404 or a non-JSON payload as missing, not as an error", () =>
    Effect.gen(function* () {
      const missing = yield* measure({ [PAGE_URL]: () => Effect.succeed(page({ url: PAGE_URL })) })
      expect(missing.result?.error).toBeNull()
      expect(missing.result?.metrics["payloadJsonExists"]).toBe(false)

      const html = yield* measure({
        [PAGE_URL]: () => Effect.succeed(page({ url: PAGE_URL })),
        [PAYLOAD_URL]: () => Effect.succeed(page({ url: PAYLOAD_URL, html: "<html>spa fallback</html>" })),
      })
      expect(html.result?.metrics["payloadJsonExists"]).toBe(false)
      expect(html.result?.metrics["payloadJsonBytes"]).toMatchObject({ median: 0 })
    }),
  )

  it.effect("records a network failure of the payload request as a collector error", () =>
    Effect.gen(function* () {
      const { result } = yield* measure({
        [PAGE_URL]: () => Effect.succeed(page({ url: PAGE_URL })),
        [PAYLOAD_URL]: () => Effect.fail(new FetchError({ url: PAYLOAD_URL, message: "ECONNRESET" })),
      })
      expect(result?.samples[0]?.error).toEqual({ _tag: "CollectorError", message: "ECONNRESET" })
      expect(result?.error).toBe("ECONNRESET")
    }),
  )
})
