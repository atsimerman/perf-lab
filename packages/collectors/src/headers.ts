import type { Collector, Metrics, PageResponse } from "@perf-lab/core"
import { Effect } from "effect"

/** Pure mapping from response headers to metrics. Missing headers become "". */
export const headerMetrics = (page: PageResponse): Metrics => {
  const h = (name: string) => page.headers[name] ?? ""
  const surrogateKey = h("surrogate-key")
  const age = Number.parseInt(h("age"), 10)
  return {
    status: page.status,
    contentType: h("content-type"),
    contentEncoding: h("content-encoding"),
    cacheControl: h("cache-control"),
    age: Number.isNaN(age) ? 0 : age,
    xCache: h("x-cache"),
    xServedBy: h("x-served-by"),
    vary: h("vary"),
    surrogateKeyPresent: surrogateKey !== "",
    surrogateKeyBytes: Buffer.byteLength(surrogateKey, "utf8"),
    surrogateKeyCount: surrogateKey.split(/\s+/).filter((k) => k !== "").length,
    httpVersion: page.httpVersion,
  }
}

export const headers: Collector = {
  name: "headers",
  neutralMetrics: ["status", "age"],
  collect: (_url, ctx) => Effect.succeed(headerMetrics(ctx.page)),
}
