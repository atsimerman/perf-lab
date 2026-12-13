import { type Collector, CollectorError, type Metrics } from "@perf-lab/core"
import { Duration, Effect } from "effect"
import type * as Playwright from "playwright-core"
import { Chromium, type ChromiumOptions, headersFor, tryBrowser } from "./chromium.ts"
import { browserInfo } from "./info.ts"
import {
  type RequestRecord,
  cumulativeLayoutShift,
  installObservers,
  isHydrationMismatch,
  networkSummary,
  readVitals,
  totalBlockingTime,
} from "./vitals.ts"

/** After `load`, wait this long at most for the network to go quiet (late LCP images, lazy chunks). */
const SETTLE = Duration.seconds(5)

/** Drops metrics the page did not produce (e.g. no LCP on an empty page) instead of storing 0. */
const present = (metrics: Record<string, number | string | boolean | null>): Metrics =>
  Object.fromEntries(
    Object.entries(metrics).filter((entry): entry is [string, number | string | boolean] => entry[1] !== null),
  )

const loadPage = async (
  context: Playwright.BrowserContext,
  url: string,
  options: ChromiumOptions,
): Promise<Metrics> => {
  const extraHeaders = headersFor(url, options.headers)
  if (Object.keys(options.headers).length > 0) {
    // Routing turns off the HTTP cache. Each sample uses a fresh context, so loads are
    // cold anyway; without headers no route is installed.
    await context.route(
      (requestUrl) => extraHeaders(requestUrl.href) !== undefined,
      (route) => route.continue({ headers: { ...route.request().headers(), ...extraHeaders(route.request().url()) } }),
    )
  }
  await context.addInitScript(installObservers)
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send("Network.enable")
  await cdp.send("Performance.enable")

  const requests = new Map<
    string,
    { url: string; type: string; status: number; transferBytes: number; failed: boolean }
  >()
  cdp.on("Network.requestWillBeSent", (event) => {
    requests.set(event.requestId, {
      url: event.request.url,
      type: event.type ?? "Other",
      status: 0,
      transferBytes: 0,
      failed: false,
    })
  })
  cdp.on("Network.responseReceived", (event) => {
    const request = requests.get(event.requestId)
    if (request) request.status = event.response.status
  })
  cdp.on("Network.loadingFinished", (event) => {
    const request = requests.get(event.requestId)
    if (request) request.transferBytes = event.encodedDataLength
  })
  cdp.on("Network.loadingFailed", (event) => {
    const request = requests.get(event.requestId)
    // Requests the page itself cancelled (navigations, aborted fetches) are not failures.
    if (request && event.canceled !== true) request.failed = true
  })
  let consoleErrors = 0
  let hydrationMismatch = false
  page.on("console", (message) => {
    if (message.type() !== "error") return
    consoleErrors++
    if (isHydrationMismatch(message.text())) hydrationMismatch = true
  })
  let pageErrors = 0
  page.on("pageerror", () => {
    pageErrors++
  })

  const response = await page.goto(url, { waitUntil: "load", timeout: Duration.toMillis(options.timeout) })
  await page.waitForLoadState("networkidle", { timeout: Duration.toMillis(SETTLE) }).catch(() => undefined)
  const vitals = await page.evaluate(readVitals)
  const { metrics: performanceMetrics } = await cdp.send("Performance.getMetrics")
  const heap = performanceMetrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? null

  return present({
    status: response?.status() ?? null,
    ttfbMs: vitals.ttfb,
    fcpMs: vitals.fcp,
    lcpMs: vitals.lcp,
    domContentLoadedMs: vitals.domContentLoaded,
    loadMs: vitals.load,
    cls: cumulativeLayoutShift(vitals.shifts),
    totalBlockingMs: totalBlockingTime(vitals.longTasks, vitals.fcp),
    longTasks: vitals.longTasks.length,
    ...networkSummary([...requests.values()] satisfies ReadonlyArray<RequestRecord>, url),
    domNodes: vitals.domNodes,
    jsHeapUsedBytes: heap,
    consoleErrors,
    pageErrors,
    hydrationMismatch,
    browserVersion: context.browser()?.version() ?? null,
  })
}

/**
 * Loads the page in headless Chromium: one cold navigation per run in a fresh browser
 * context (no cache, no cookies), desktop viewport, no CPU or network throttling. Reports
 * paint timings, Web Vitals, network totals, console errors and Vue hydration mismatches.
 */
export const browser: Collector<Chromium> = {
  ...browserInfo,
  collect: (url) =>
    Effect.gen(function* () {
      const chromium = yield* Chromium
      const instance = yield* chromium.playwright
      const { userAgent } = chromium.options
      return yield* chromium.exclusive(
        Effect.acquireUseRelease(
          tryBrowser("cannot open a browser context", () =>
            instance.newContext(userAgent === undefined ? {} : { userAgent }),
          ),
          (context) => tryBrowser("page load failed", () => loadPage(context, url, chromium.options)),
          (context) => Effect.promise(() => context.close().catch(() => undefined)),
        ),
      )
    }).pipe(
      Effect.mapError(
        (error) => new CollectorError({ collector: "browser", url, message: error.message, cause: error }),
      ),
    ),
}
