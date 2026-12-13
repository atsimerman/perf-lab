import http from "node:http"
import type { AddressInfo } from "node:net"
import { Chromium, LighthouseSettings, browser, lighthouse } from "@perf-lab/browser"
import { type RunContext, defaultRegression } from "@perf-lab/core"
import { describe, expect, layer } from "@effect/vitest"
import { Duration, Effect, Exit } from "effect"

interface Seen {
  readonly path: string
  readonly secret: string | undefined
}

const listen = (handler: http.RequestListener) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const server = http.createServer(handler)
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
      return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
    }),
    ({ server }) =>
      Effect.promise(
        () =>
          new Promise<void>((resolve) => {
            server.closeAllConnections()
            server.close(() => resolve())
          }),
      ),
  )

/** A third-party origin (other port) and a target page with a long task, a layout shift, errors. */
const sites = Effect.gen(function* () {
  const thirdPartySeen: Array<Seen> = []
  const targetSeen: Array<Seen> = []
  const record = (list: Array<Seen>, req: http.IncomingMessage) => {
    const secret = req.headers["x-secret"]
    list.push({ path: req.url ?? "", secret: typeof secret === "string" ? secret : undefined })
  }
  const thirdParty = yield* listen((req, res) => {
    record(thirdPartySeen, req)
    res.writeHead(200, { "content-type": "text/javascript" })
    res.end("window.thirdParty = true")
  })
  const target = yield* listen((req, res) => {
    record(targetSeen, req)
    switch (req.url) {
      case "/":
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title>
<meta name="viewport" content="width=device-width"></head>
<body><h1>Fixture page</h1><p>${"Some text. ".repeat(80)}</p><img src="/missing.png" width="10" height="10" alt="">
<script src="${thirdParty.url}/tp.js"></script><script src="/app.js"></script></body></html>`)
        return
      case "/app.js":
        res.writeHead(200, { "content-type": "text/javascript" })
        res.end(`console.error("Hydration completed but contains mismatches.")
setTimeout(() => {
  const end = performance.now() + 150
  while (performance.now() < end) {}
  document.body.insertAdjacentHTML("afterbegin", '<div style="height:300px">late banner</div>')
  throw new Error("boom")
}, 200)`)
        return
      case "/error":
        res.writeHead(500, { "content-type": "text/html" })
        res.end("<html><body>server error</body></html>")
        return
      default:
        res.writeHead(404, { "content-type": "text/plain" })
        res.end("not found")
    }
  })
  return { target, targetSeen, thirdPartySeen }
})

// The collectors ignore the shared HTTP response; they load the page themselves.
const ctx = {} as RunContext

describe("browser collectors (real Chromium)", () => {
  layer(Chromium.layer({ headers: { "x-secret": "s3" }, timeout: Duration.seconds(15) }), {
    timeout: "2 minutes",
    excludeTestServices: true,
  })((it) => {
    it.effect(
      "browser: Web Vitals, network, console errors; extra headers only to the target origin",
      () =>
        Effect.gen(function* () {
          const { target, targetSeen, thirdPartySeen } = yield* sites
          const metrics = yield* browser.collect(`${target.url}/`, ctx)

          expect(metrics).toMatchObject({ status: 200, crossOriginRequests: 1, hydrationMismatch: true, pageErrors: 1 })
          for (const name of [
            "ttfbMs",
            "fcpMs",
            "lcpMs",
            "domContentLoadedMs",
            "loadMs",
            "transferBytes",
            "jsHeapUsedBytes",
          ]) {
            expect({ [name]: metrics[name] }).toEqual({
              [name]: expect.toSatisfy((v: unknown) => typeof v === "number" && v > 0),
            })
          }
          expect(metrics["cls"]).toBeGreaterThan(0)
          expect(metrics["totalBlockingMs"]).toBeGreaterThanOrEqual(80)
          expect(metrics["requests"]).toBeGreaterThanOrEqual(4)
          expect(metrics["failedRequests"]).toBeGreaterThanOrEqual(1)
          expect(metrics["consoleErrors"]).toBeGreaterThanOrEqual(2) // the mismatch + the 404
          expect(metrics["browserVersion"]).toMatch(/^\d+\./)
          // Every timing has a noise threshold (the 5% default would flag noise as a regression).
          const timings = Object.keys(metrics).filter((m) => m.endsWith("Ms"))
          expect(timings.filter((m) => defaultRegression.metrics[`browser.${m}`] === undefined)).toEqual([])

          expect(targetSeen.map((s) => s.path)).toEqual(expect.arrayContaining(["/", "/app.js", "/missing.png"]))
          expect(targetSeen.every((s) => s.secret === "s3")).toBe(true)
          expect(thirdPartySeen).toEqual([{ path: "/tp.js", secret: undefined }])
        }),
      { timeout: 60_000 },
    )

    it.effect(
      "lighthouse: scores and lab metrics; extra headers only to the target origin",
      () =>
        Effect.gen(function* () {
          const { target, targetSeen, thirdPartySeen } = yield* sites
          const metrics = yield* lighthouse
            .collect(`${target.url}/`, ctx)
            .pipe(Effect.provideService(LighthouseSettings, { preset: "desktop" }))

          expect(metrics).toMatchObject({ preset: "desktop", lighthouseVersion: expect.stringMatching(/^13\./) })
          for (const name of ["performanceScore", "accessibilityScore", "bestPracticesScore", "seoScore"]) {
            expect({ [name]: metrics[name] }).toEqual({
              [name]: expect.toSatisfy((v: unknown) => typeof v === "number" && v >= 0 && v <= 100),
            })
          }
          expect(metrics["lcpMs"]).toBeGreaterThan(0)
          expect(metrics["requests"]).toBeGreaterThanOrEqual(4)

          // Lighthouse's own robots.txt check does not go through the page, so it has no header.
          const pageRequests = targetSeen.filter((s) => s.path !== "/robots.txt")
          expect(pageRequests.map((s) => s.path)).toEqual(expect.arrayContaining(["/", "/app.js"]))
          expect(pageRequests.every((s) => s.secret === "s3")).toBe(true)
          expect(thirdPartySeen.map((s) => s.secret)).toEqual([undefined])
        }),
      { timeout: 90_000 },
    )

    it.effect(
      "lighthouse: a page Lighthouse cannot audit fails the sample with its error code",
      () =>
        Effect.gen(function* () {
          const { target } = yield* sites
          const exit = yield* Effect.exit(lighthouse.collect(`${target.url}/error`, ctx))
          expect(Exit.isFailure(exit)).toBe(true)
          if (Exit.isFailure(exit)) expect(String(exit.cause)).toMatch(/CollectorError.*ERRORED_DOCUMENT_REQUEST/s)
        }),
      { timeout: 90_000 },
    )
  })
})

describe("browser collectors without Chromium", () => {
  layer(Chromium.layer({ headers: {}, timeout: Duration.seconds(5), executablePath: "/nonexistent/chrome" }), {
    excludeTestServices: true,
  })((it) => {
    it.effect("report the launch failure as a CollectorError", () =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(browser.collect("http://127.0.0.1:1/", ctx))
        expect(error._tag).toBe("CollectorError")
        expect(error.message).toMatch(/^cannot launch Chromium/)
      }),
    )
  })
})
