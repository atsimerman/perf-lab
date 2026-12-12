import {
  CollectorError,
  type Collector,
  FetchError,
  type PageResponse,
  PageFetcher,
  type RunOptions,
  measureUrl,
  runUrls,
} from "@perf-lab/core"
import { describe, expect, it } from "@effect/vitest"
import { Duration, Effect, Fiber } from "effect"
import { TestClock } from "effect/testing"

const page = (url: string, status = 200, cache = "MISS"): PageResponse => ({
  url,
  status,
  headers: { "x-cache": cache },
  body: new TextEncoder().encode("<html></html>"),
  transferBytes: 10,
  httpVersion: "2",
  timing: { ttfbMs: 5, totalMs: 6 },
})

const options: RunOptions = {
  urls: ["https://example.test/"],
  runs: 2,
  concurrency: 1,
  label: "test",
  warmup: false,
  timeout: Duration.seconds(1),
  retries: 2,
}

const size: Collector = {
  name: "size",
  collect: (_url, ctx) => Effect.succeed({ bytes: ctx.page.body.byteLength, cache: ctx.page.headers["x-cache"] ?? "" }),
}
const broken: Collector = {
  name: "broken",
  collect: (url) => Effect.fail(new CollectorError({ collector: "broken", url, message: "boom" })),
}

describe("runner", () => {
  it.effect("retries 503 and records the attempts; a failing collector stays isolated", () =>
    Effect.gen(function* () {
      let calls = 0
      const fetcher = PageFetcher.stub((url) => {
        calls++
        return Effect.succeed(page(url, calls === 1 ? 503 : 200, calls === 2 ? "MISS" : "HIT"))
      })
      const fiber = yield* measureUrl(options.urls[0] ?? "", options, [size, broken]).pipe(
        Effect.provide(fetcher),
        Effect.forkChild,
      )
      yield* TestClock.adjust("10 seconds")
      const [sizeResult, brokenResult] = yield* Fiber.join(fiber)

      expect(sizeResult?.samples.map((s) => [s.attempts, s.cache, s.ok])).toEqual([
        [2, "MISS", true],
        [1, "HIT", true],
      ])
      expect(sizeResult?.metrics["bytes"]).toEqual({ median: 13, min: 13, max: 13, p95: 13, n: 2 })
      expect(sizeResult?.metrics["cache"]).toBe("MISS")
      expect(sizeResult?.error).toBeNull()
      expect(brokenResult?.samples.every((s) => !s.ok && s.error?._tag === "CollectorError")).toBe(true)
      expect(brokenResult?.error).toBe("boom")
    }),
  )

  it.effect("records a timeout per run without failing the run", () =>
    Effect.gen(function* () {
      const fetcher = PageFetcher.stub(() => Effect.never)
      const fiber = yield* measureUrl("https://example.test/slow", { ...options, retries: 1 }, [size]).pipe(
        Effect.provide(fetcher),
        Effect.forkChild,
      )
      yield* TestClock.adjust("1 minute")
      const [result] = yield* Fiber.join(fiber)
      expect(result?.samples.map((s) => [s.ok, s.attempts, s.error?._tag])).toEqual([
        [false, 2, "TimeoutError"],
        [false, 2, "TimeoutError"],
      ])
      expect(result?.error).toMatch(/no response within 1000 ms/)
    }),
  )

  it.effect("does not retry a non-retryable failure and measures 404s", () =>
    Effect.gen(function* () {
      let calls = 0
      const fetcher = PageFetcher.stub((url) => {
        calls++
        return url.endsWith("/404")
          ? Effect.succeed(page(url, 404))
          : Effect.fail(new FetchError({ url, status: 400, message: "bad" }))
      })
      const results = yield* runUrls(
        { ...options, urls: ["https://example.test/404", "https://example.test/bad"], runs: 1 },
        [size],
        () => Effect.void,
      ).pipe(Effect.provide(fetcher))
      expect(results.map((r) => [r.url, r.error])).toEqual([
        ["https://example.test/404", null],
        ["https://example.test/bad", "bad"],
      ])
      expect(calls).toBe(2)
    }),
  )
})
