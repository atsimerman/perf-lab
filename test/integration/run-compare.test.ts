import { exitCodeFor, runCli } from "@perf-lab/cli"
import { NodeServices } from "@effect/platform-node"
import { describe, expect, it } from "@effect/vitest"
import { Effect, Exit, Layer } from "effect"
import { TestConsole } from "effect/testing"
import { TestPg } from "../support/pg.ts"
import { type FixtureServer, startFixtureServer } from "./server.ts"

const server = Effect.acquireRelease(
  Effect.promise(() => startFixtureServer()),
  (s: FixtureServer) => Effect.promise(() => s.close()),
)

/** Runs the real CLI (argv in, exit code + captured stdout out) against one shared temp schema. */
const cli = Effect.gen(function* () {
  // Build the temp-schema PgClient once, so all commands of the test share it.
  const pg = Layer.succeedContext(yield* Layer.build(TestPg))
  return (argv: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const exit = yield* runCli(pg)(argv).pipe(Effect.exit)
      const lines = yield* TestConsole.logLines
      return { code: exitCodeFor(exit), exit, stdout: lines.map(String).join("\n") }
    }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, TestConsole.layer)))
})

const json = (stdout: string): unknown => JSON.parse(stdout)

describe("run → compare (local fixture server, temp Postgres schema)", () => {
  it.live("stores two runs and fails on the regression between them", () =>
    Effect.gen(function* () {
      const site = yield* server
      const run = yield* cli
      const urls = ["/", "/flaky", "/hang", "/missing"].map((p) => `${site.url}${p}`)
      const common = [
        "--runs",
        "2",
        "--timeout",
        "300 millis",
        "--retries",
        "1",
        "--json",
        "--budgets",
        "test/integration/budgets.json",
      ]

      const first = yield* run([
        "run",
        ...urls,
        "--label",
        "baseline",
        "--header",
        "Authorization: Basic c2VjcmV0",
        ...common,
      ])
      expect(first.code).toBe(0)
      const a = json(first.stdout) as {
        runId: number
        results: ReadonlyArray<{
          url: string
          collector: string
          error: string | null
          samples: ReadonlyArray<{ attempts: number; cache: string; ok: boolean; error?: { _tag: string } }>
          metrics: Record<string, unknown>
        }>
      }
      const of = (url: string, collector: string) =>
        a.results.find((r) => r.url === `${site.url}${url}` && r.collector === collector)

      // Extra headers reach the server; the stored config keeps only redacted values.
      expect(site.lastHeaders()).toMatchObject({ authorization: "Basic c2VjcmV0", "accept-encoding": "br, gzip" })
      const shown = json((yield* run(["show", String(a.runId), "--json"])).stdout) as {
        run: { config: { headers: unknown } }
      }
      expect(shown.run.config.headers).toEqual({ authorization: "***" })

      // Cache status is recorded per run.
      expect(of("/", "html")?.samples.map((s) => s.cache)).toEqual(["MISS", "HIT"])
      expect(of("/", "nuxt")?.metrics["payloadJsonExists"]).toBe(true)
      expect(of("/", "headers")?.metrics["httpVersion"]).toBe("1.1")
      // 503 → retried → 200 on the second attempt.
      expect(of("/flaky", "html")?.samples.map((s) => [s.ok, s.attempts])).toEqual([
        [true, 2],
        [true, 1],
      ])
      // The hanging URL times out on every attempt, is recorded, and does not abort the run.
      expect(of("/hang", "html")?.samples.map((s) => [s.ok, s.attempts, s.error?._tag])).toEqual([
        [false, 2, "TimeoutError"],
        [false, 2, "TimeoutError"],
      ])
      expect(of("/hang", "html")?.error).toMatch(/no response within 300 ms/)
      // A 404 is a measured response, not a failure.
      expect(of("/missing", "headers")?.metrics["status"]).toMatchObject({ median: 404 })
      expect(of("/missing", "html")?.error).toBeNull()

      site.padding = 20_000
      const second = yield* run(["run", ...urls, "--label", "bigger", "--warmup", ...common])
      // The padded page breaks the rawBytes budget: stored anyway, but the run exits 1.
      expect(second.code).toBe(1)
      const b = json(second.stdout) as {
        runId: number
        budgetViolations: ReadonlyArray<{ metric: string; url: string }>
      }
      expect(b.budgetViolations).toEqual([expect.objectContaining({ metric: "html.rawBytes", url: `${site.url}/` })])

      const list = yield* run(["list", "--json"])
      expect(
        (json(list.stdout) as ReadonlyArray<{ id: number; label: string; failures: number }>).map((r) => [
          r.id,
          r.label,
          r.failures,
        ]),
      ).toEqual([
        [b.runId, "bigger", 3],
        [a.runId, "baseline", 3],
      ])

      const compare = yield* run([
        "compare",
        String(a.runId),
        String(b.runId),
        "--json",
        "--fail-on-regression",
        "--budgets",
        "test/integration/budgets.json",
      ])
      expect(compare.code).toBe(1)
      expect(Exit.isFailure(compare.exit)).toBe(true)
      const diff = json(compare.stdout) as {
        comparison: {
          regressions: number
          urls: ReadonlyArray<{ key: string; metrics: ReadonlyArray<{ metric: string; status: string }> }>
        }
        budgetViolations: ReadonlyArray<{ metric: string }>
      }
      const home = diff.comparison.urls.find((u) => u.key === "/")
      expect(home?.metrics.find((m) => m.metric === "html.rawBytes")?.status).toBe("regression")
      expect(home?.metrics.find((m) => m.metric === "headers.status")?.status).toBe("unchanged")
      expect(diff.comparison.regressions).toBeGreaterThan(0)
      expect(diff.budgetViolations.map((v) => v.metric)).toContain("html.rawBytes")

      // Without --fail-on-regression the same diff exits 0.
      expect((yield* run(["compare", String(a.runId), String(b.runId), "--json"])).code).toBe(0)
    }),
  )

  it.live(
    "measures in Chromium when the browser collectors are selected",
    () =>
      Effect.gen(function* () {
        const site = yield* server
        const run = yield* cli
        const result = yield* run([
          "run",
          `${site.url}/`,
          `${site.url}/missing`,
          "--label",
          "browser",
          "--runs",
          "1",
          "--concurrency",
          "4",
          "--collectors",
          "headers,browser,lighthouse",
          "--lighthouse-preset",
          "desktop",
          "--json",
        ])
        expect(result.code).toBe(0)
        const out = json(result.stdout) as {
          runId: number
          results: ReadonlyArray<{
            url: string
            collector: string
            error: string | null
            metrics: Record<string, unknown>
          }>
        }
        const of = (path: string, collector: string) =>
          out.results.find((r) => r.url === `${site.url}${path}` && r.collector === collector)
        expect(out.results.map((r) => r.collector)).toEqual([
          "headers",
          "browser",
          "lighthouse",
          "headers",
          "browser",
          "lighthouse",
        ])
        expect(of("/", "browser")?.error).toBeNull()
        expect(of("/", "browser")?.metrics["lcpMs"]).toMatchObject({ n: 1 })
        expect(of("/", "lighthouse")?.metrics["preset"]).toBe("desktop")
        expect(of("/", "lighthouse")?.metrics["performanceScore"]).toMatchObject({ n: 1 })
        // A 404 page is measured by the browser, but Lighthouse refuses to audit it.
        expect(of("/missing", "browser")?.metrics["status"]).toMatchObject({ median: 404 })
        expect(of("/missing", "lighthouse")?.error).toMatch(/ERRORED_DOCUMENT_REQUEST/)

        const shown = json((yield* run(["show", String(out.runId), "--json"])).stdout) as {
          run: { config: Record<string, unknown> }
        }
        expect(shown.run.config).toMatchObject({
          concurrency: 1,
          browserUserAgent: "browser default",
          lighthousePreset: "desktop",
          collectors: ["headers", "browser", "lighthouse"],
        })
      }),
    { timeout: 120_000 },
  )

  it.live("exits 2 with a JSON error for bad input", () =>
    Effect.gen(function* () {
      const run = yield* cli
      const missing = yield* run(["show", "424242", "--json"])
      expect(missing.code).toBe(2)
      expect(json(missing.stdout)).toEqual({ error: { _tag: "RunNotFound", message: "run #424242 not found" } })
      expect((yield* run(["run", "--label", "x", "--json"])).code).toBe(2)
      expect((yield* run(["run", "ftp://nope", "--label", "x"])).code).toBe(2)
      const unknown = yield* run([
        "run",
        "http://127.0.0.1:1/",
        "--label",
        "x",
        "--collectors",
        "html,chrome",
        "--json",
      ])
      expect(unknown.code).toBe(2)
      expect(json(unknown.stdout)).toMatchObject({
        error: {
          _tag: "InputError",
          message: expect.stringMatching(/chrome.*known: html, headers, nuxt, browser, lighthouse/),
        },
      })
    }),
  )
})
