import { messageOf } from "@perf-lab/core"
import { Context, Data, type Duration, Effect, Layer, Scope, Semaphore } from "effect"
import type * as Playwright from "playwright-core"
import type * as Puppeteer from "puppeteer-core"

/** Chromium could not be started or driven. Collectors turn it into a `CollectorError`. */
export class BrowserError extends Data.TaggedError("BrowserError")<{
  readonly message: string
  readonly cause?: unknown
}> {}

export interface ChromiumOptions {
  /** Extra request headers (auth, cache bypass). Sent only to the measured URL's origin. */
  readonly headers: Readonly<Record<string, string>>
  /** Replaces the browser's own user agent when set. */
  readonly userAgent?: string | undefined
  /** Navigation timeout of the `browser` collector. */
  readonly timeout: Duration.Duration
  /** Chromium binary. Default: the one `playwright-core install chromium` put in place. */
  readonly executablePath?: string | undefined
}

export interface ChromiumShape {
  readonly options: ChromiumOptions
  /** Playwright's Chromium, launched on first use and closed with the layer. */
  readonly playwright: Effect.Effect<Playwright.Browser, BrowserError>
  /** The same binary driven by Puppeteer (what Lighthouse needs), also launched lazily. */
  readonly puppeteer: Effect.Effect<Puppeteer.Browser, BrowserError>
  /**
   * Runs one browser measurement at a time. Two pages loading at once would compete for
   * CPU and skew each other's timings, even when the runner measures URLs in parallel.
   */
  readonly exclusive: <A, E, R>(self: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
}

/**
 * No Chromium sandbox: it needs user namespaces, which Docker's default seccomp profile
 * blocks. The devcontainer is the isolation boundary instead (see README "Browser collectors").
 */
const CHROMIUM_ARGS = ["--no-sandbox"]

export const tryBrowser = <A>(what: string, run: () => Promise<A>): Effect.Effect<A, BrowserError> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new BrowserError({ message: `${what}: ${messageOf(cause)}`, cause }),
  })

const executablePath = async (options: ChromiumOptions): Promise<string> =>
  options.executablePath ?? (await import("playwright-core")).chromium.executablePath()

// The libraries are imported on first use: they add ~0.5 s of startup, which every CLI
// command would pay otherwise.
const launchPlaywright = (options: ChromiumOptions) =>
  Effect.acquireRelease(
    tryBrowser("cannot launch Chromium", async () => {
      const { chromium } = await import("playwright-core")
      return chromium.launch({
        // Full Chromium in new headless mode (the same binary Lighthouse uses), not the
        // separate headless shell, which is not installed.
        channel: "chromium",
        args: CHROMIUM_ARGS,
        ...(options.executablePath === undefined ? {} : { executablePath: options.executablePath }),
      })
    }),
    (browser) => Effect.promise(() => browser.close().catch(() => undefined)),
  )

const launchPuppeteer = (options: ChromiumOptions) =>
  Effect.acquireRelease(
    tryBrowser("cannot launch Chromium", async () => {
      const { default: puppeteer } = await import("puppeteer-core")
      return puppeteer.launch({ executablePath: await executablePath(options), headless: true, args: CHROMIUM_ARGS })
    }),
    (browser) => Effect.promise(() => browser.close().catch(() => undefined)),
  )

const make = Effect.fn("Chromium.make")(function* (options: ChromiumOptions) {
  const scope = yield* Effect.scope
  const semaphore = yield* Semaphore.make(1)
  // cached: one browser per layer, also when the launch fails (every sample then reports
  // the same launch error instead of retrying it).
  const playwright = yield* Effect.cached(launchPlaywright(options).pipe(Scope.provide(scope)))
  const puppeteer = yield* Effect.cached(launchPuppeteer(options).pipe(Scope.provide(scope)))
  return {
    options,
    playwright,
    puppeteer,
    exclusive: (self) => semaphore.withPermit(self),
  } satisfies ChromiumShape
})

/** Headless Chromium for the browser collectors. Nothing starts until a collector needs it. */
export class Chromium extends Context.Service<Chromium, ChromiumShape>()("perf-lab/Chromium") {
  static readonly layer = (options: ChromiumOptions) => Layer.effect(Chromium, make(options))
}

/**
 * Returns the extra headers for a request, or undefined when they must not be sent:
 * only requests to the measured URL's origin get them, so a staging password or a cache
 * bypass token never reaches analytics, CDNs or other third parties.
 */
export const headersFor =
  (targetUrl: string, headers: Readonly<Record<string, string>>) =>
  (requestUrl: string): Readonly<Record<string, string>> | undefined => {
    if (Object.keys(headers).length === 0) return undefined
    const target = URL.parse(targetUrl)?.origin
    return target !== undefined && URL.parse(requestUrl)?.origin === target ? headers : undefined
  }
