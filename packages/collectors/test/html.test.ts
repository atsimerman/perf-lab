import { html, htmlStructure, parseHtml } from "@perf-lab/collectors"
import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { context, nuxtPageHtml, page } from "./fixtures.ts"

describe("html collector", () => {
  it("counts elements, tags and inline script/style bytes", () => {
    const structure = htmlStructure(parseHtml(nuxtPageHtml))
    expect(structure).toEqual({
      domNodes: 23,
      inlineScriptBytes: expect.any(Number),
      inlineScriptCount: 2,
      inlineStyleBytes: Buffer.byteLength(":root{--brand:#003366}body{margin:0}"),
      linkTags: 3,
      scriptTags: 3,
    })
    // NUXT_DATA + window.__NUXT__ config, the module script has a src and is not inline.
    const data = /id="__NUXT_DATA__">([^<]*)</.exec(nuxtPageHtml)?.[1] ?? ""
    const config = /<script>(window\.__NUXT__[^<]*)</.exec(nuxtPageHtml)?.[1] ?? ""
    expect(structure.inlineScriptBytes).toBe(Buffer.byteLength(data) + Buffer.byteLength(config))
  })

  it.effect("reports sizes and timings of the shared page response", () =>
    Effect.gen(function* () {
      const p = page()
      const metrics = yield* html.collect(p.url, context(p))
      expect(metrics).toMatchObject({ rawBytes: p.body.byteLength, transferBytes: 1234, ttfbMs: 42, totalMs: 50 })
      expect(metrics["gzipBytes"]).toBeGreaterThan(0)
      expect(metrics["brotliBytes"]).toBeLessThan(metrics["gzipBytes"] as number)
      expect(metrics["gzipBytes"]).toBeLessThan(p.body.byteLength)
    }),
  )

  it.effect("handles an empty body", () =>
    Effect.gen(function* () {
      const p = page({ html: "" })
      const metrics = yield* html.collect(p.url, context(p))
      expect(metrics).toMatchObject({ rawBytes: 0, domNodes: 0, scriptTags: 0, inlineScriptCount: 0 })
    }),
  )
})
