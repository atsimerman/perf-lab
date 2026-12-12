import { headerMetrics } from "@perf-lab/collectors"
import { describe, expect, it } from "@effect/vitest"
import { fastlyHit, fastlyMiss, page } from "./fixtures.ts"

describe("headers collector", () => {
  it("maps a Fastly MISS with surrogate keys", () => {
    expect(headerMetrics(page({ headers: fastlyMiss }))).toEqual({
      status: 200,
      contentType: "text/html; charset=utf-8",
      contentEncoding: "br",
      cacheControl: "public, max-age=0, s-maxage=3600",
      age: 0,
      xCache: "MISS, MISS",
      xServedBy: "cache-fra-etou8220077-FRA, cache-fra-etou8220123-FRA",
      vary: "Accept-Encoding, sw-context-token",
      surrogateKeyPresent: true,
      surrogateKeyBytes: Buffer.byteLength("page category-12 product-345 product-346"),
      surrogateKeyCount: 4,
      httpVersion: "2",
    })
  })

  it("maps a Fastly HIT without surrogate keys and reports missing headers as empty", () => {
    const metrics = headerMetrics(page({ headers: fastlyHit, httpVersion: "1.1", status: 304 }))
    expect(metrics).toMatchObject({
      status: 304,
      age: 1234,
      xCache: "HIT, HIT",
      contentEncoding: "gzip",
      surrogateKeyPresent: false,
      surrogateKeyBytes: 0,
      surrogateKeyCount: 0,
      httpVersion: "1.1",
    })
    expect(headerMetrics(page({ headers: {} }))).toMatchObject({ xCache: "", vary: "", age: 0, cacheControl: "" })
  })
})
