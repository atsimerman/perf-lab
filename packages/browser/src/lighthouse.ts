import { type Collector, CollectorError, type Metrics } from "@perf-lab/core"
import { Context, Duration, Effect } from "effect"
import type * as Puppeteer from "puppeteer-core"
import { BrowserError, Chromium, type ChromiumOptions, headersFor, tryBrowser } from "./chromium.ts"
import { LIGHTHOUSE_CATEGORIES, lighthouseInfo } from "./info.ts"

export type LighthousePreset = "mobile" | "desktop"

/** Lighthouse settings of a run: `mobile` is Lighthouse's (and PageSpeed Insights') default. */
export const LighthouseSettings = Context.Reference<{ readonly preset: LighthousePreset }>(
  "perf-lab/LighthouseSettings",
  {
    defaultValue: () => ({ preset: "mobile" }),
  },
)

/** A whole Lighthouse run (load, trace, audits). Lighthouse's own page load limit is 45 s. */
const RUN_TIMEOUT = Duration.minutes(3)

interface AuditLike {
  readonly numericValue?: number | undefined
  readonly details?: unknown
}

/** The part of a Lighthouse result (LHR) the collector reads. */
export interface LhrLike {
  readonly lighthouseVersion: string
  readonly runtimeError?: { readonly code: string; readonly message: string } | undefined
  readonly categories: Readonly<Record<string, { readonly score: number | null } | undefined>>
  readonly audits: Readonly<Record<string, AuditLike | undefined>>
}

const detail = (audit: AuditLike | undefined, key: string): number | null => {
  const details = audit?.details
  if (typeof details !== "object" || details === null) return null
  const value = (details as Record<string, unknown>)[key]
  return typeof value === "number" ? value : null
}

const diagnostic = (lhr: LhrLike, key: string): number | null => {
  const items = (
    lhr.audits["diagnostics"]?.details as { readonly items?: ReadonlyArray<Record<string, unknown>> } | undefined
  )?.items
  const value = items?.[0]?.[key]
  return typeof value === "number" ? value : null
}

/** Maps a Lighthouse result to metrics. Scores become 0-100; missing audits are left out. */
export const lighthouseMetrics = (lhr: LhrLike, preset: LighthousePreset): Metrics => {
  const numeric = (id: string) => lhr.audits[id]?.numericValue ?? null
  const scores = Object.entries(LIGHTHOUSE_CATEGORIES).map(([category, metric]) => {
    const score = lhr.categories[category]?.score
    return [metric, typeof score === "number" ? Math.round(score * 100) : null] as const
  })
  const metrics: Record<string, number | string | null> = {
    ...Object.fromEntries(scores),
    fcpMs: numeric("first-contentful-paint"),
    lcpMs: numeric("largest-contentful-paint"),
    tbtMs: numeric("total-blocking-time"),
    cls: numeric("cumulative-layout-shift"),
    speedIndexMs: numeric("speed-index"),
    interactiveMs: numeric("interactive"),
    ttfbMs: numeric("server-response-time"),
    renderBlockingMs: numeric("render-blocking-insight"),
    mainThreadMs: numeric("mainthread-work-breakdown"),
    jsBootupMs: numeric("bootup-time"),
    totalBytes: numeric("total-byte-weight"),
    unusedJsBytes: detail(lhr.audits["unused-javascript"], "overallSavingsBytes"),
    unusedCssBytes: detail(lhr.audits["unused-css-rules"], "overallSavingsBytes"),
    requests: diagnostic(lhr, "numRequests"),
    domNodes: numeric("dom-size-insight"),
    preset,
    lighthouseVersion: lhr.lighthouseVersion,
  }
  return Object.fromEntries(
    Object.entries(metrics).filter((entry): entry is [string, number | string] => entry[1] !== null),
  )
}

const audit = async (page: Puppeteer.Page, url: string, preset: LighthousePreset, options: ChromiumOptions) => {
  const extraHeaders = headersFor(url, options.headers)
  if (Object.keys(options.headers).length > 0) {
    // Lighthouse's own `extraHeaders` go to every origin; request interception adds them to
    // the target origin only.
    await page.setRequestInterception(true)
    page.on("request", (request) => {
      if (request.isInterceptResolutionHandled()) return
      const extra = extraHeaders(request.url())
      void (extra === undefined
        ? request.continue()
        : request.continue({ headers: { ...request.headers(), ...extra } }))
    })
  }
  const { default: lighthouse } = await import("lighthouse")
  const config = preset === "desktop" ? (await import("lighthouse/core/config/desktop-config.js")).default : undefined
  const result = await lighthouse(
    url,
    {
      logLevel: "error",
      output: "json",
      onlyCategories: Object.keys(LIGHTHOUSE_CATEGORIES),
      ...(options.userAgent === undefined ? {} : { emulatedUserAgent: options.userAgent }),
    },
    config,
    page,
  )
  if (result === undefined) throw new Error("Lighthouse returned no result")
  return result.lhr
}

/**
 * Runs a Lighthouse audit (performance, accessibility, best practices, SEO) per run, on
 * the same Chromium binary as the `browser` collector. Lighthouse's default throttling
 * applies: simulated slow 4G and 4x CPU slowdown for `mobile`, none for `desktop`.
 */
export const lighthouse: Collector<Chromium> = {
  ...lighthouseInfo,
  collect: (url) =>
    Effect.gen(function* () {
      const chromium = yield* Chromium
      const { preset } = yield* LighthouseSettings
      const instance = yield* chromium.puppeteer
      const lhr = yield* chromium.exclusive(
        Effect.acquireUseRelease(
          tryBrowser("cannot open a page", () => instance.newPage()),
          (page) => tryBrowser("Lighthouse failed", () => audit(page, url, preset, chromium.options)),
          (page) => Effect.promise(() => page.close().catch(() => undefined)),
        ).pipe(
          Effect.timeoutOrElse({
            duration: RUN_TIMEOUT,
            orElse: () =>
              Effect.fail(
                new BrowserError({ message: `Lighthouse did not finish within ${Duration.format(RUN_TIMEOUT)}` }),
              ),
          }),
        ),
      )
      if (lhr.runtimeError) {
        return yield* new BrowserError({ message: `Lighthouse: ${lhr.runtimeError.code}: ${lhr.runtimeError.message}` })
      }
      return lighthouseMetrics(lhr, preset)
    }).pipe(
      Effect.mapError(
        (error) => new CollectorError({ collector: "lighthouse", url, message: error.message, cause: error }),
      ),
    ),
}
