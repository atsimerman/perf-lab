import { Duration, Effect, Ref, Result, Schedule } from "effect"
import { FetchError, TimeoutError, toErrorInfo } from "./errors.ts"
import { PageFetcher } from "./fetcher.ts"
import { aggregate } from "./stats.ts"
import type { Collector, CollectorResult, FetchInit, PageResponse, RunContext, Sample } from "./types.ts"

export interface RunOptions {
  readonly urls: ReadonlyArray<string>
  readonly runs: number
  readonly concurrency: number
  readonly label: string
  readonly warmup: boolean
  readonly timeout: Duration.Duration
  readonly retries: number
}

/** Gateway errors are usually transient at the CDN/origin edge, so they are retried. */
const RETRYABLE_STATUS = new Set([502, 503, 504])

const isRetryable = (error: FetchError | TimeoutError): boolean =>
  error._tag === "TimeoutError" || error.status === undefined || RETRYABLE_STATUS.has(error.status)

interface Attempted {
  readonly result: Result.Result<PageResponse, FetchError | TimeoutError>
  readonly attempts: number
}

/**
 * One logical request: per-attempt timeout, exponential backoff with jitter, retries only
 * for network errors, timeouts and 502/503/504. Other statuses (404, 500) are measured.
 */
const makeRequester = (fetcher: PageFetcher["Service"], options: RunOptions) =>
  Effect.fn("request")(function* (url: string, init?: FetchInit) {
    const attempts = yield* Ref.make(0)
    const timeoutMs = Duration.toMillis(options.timeout)
    const result = yield* Ref.update(attempts, (n) => n + 1).pipe(
      // suspend: every retry must call the fetcher again, not re-run one prebuilt effect.
      Effect.andThen(Effect.suspend(() => fetcher.fetchPage(url, init))),
      Effect.timeoutOrElse({
        duration: options.timeout,
        orElse: () => Effect.fail(new TimeoutError({ url, timeoutMs, message: `no response within ${timeoutMs} ms` })),
      }),
      Effect.filterOrFail(
        (page) => !RETRYABLE_STATUS.has(page.status),
        (page) => new FetchError({ url, status: page.status, message: `HTTP ${page.status}` }),
      ),
      Effect.retry({
        schedule: Schedule.exponential("200 millis").pipe(Schedule.jittered),
        times: options.retries,
        while: isRetryable,
      }),
      Effect.result,
    )
    return { result, attempts: yield* Ref.get(attempts) } satisfies Attempted
  })

/** Fastly/Varnish `x-cache`, with fallbacks for other CDNs so a non-Fastly target is not blank. */
const CACHE_HEADERS = ["x-cache", "cf-cache-status", "x-cache-status"] as const
const cacheStatus = (page: PageResponse): string =>
  CACHE_HEADERS.map((name) => page.headers[name]).find((value) => value !== undefined) ?? ""

const failedSample = (run: number, attempts: number, error: { _tag: string; message: string }): Sample => ({
  run,
  attempts,
  cache: "",
  ok: false,
  error: toErrorInfo(error),
  metrics: {},
})

/** Measures one URL: optional warm-up, then `runs` sequential runs, each shared by all collectors. */
export const measureUrl = Effect.fn("measureUrl")(function* <R>(
  url: string,
  options: RunOptions,
  collectors: ReadonlyArray<Collector<R>>,
) {
  const fetcher = yield* PageFetcher
  const request = makeRequester(fetcher, options)
  const fetchPage = (u: string, init?: FetchInit) =>
    request(u, init).pipe(Effect.flatMap(({ result }) => Effect.fromResult(result)))

  if (options.warmup) yield* Effect.ignore(request(url))

  const samples = new Map<string, Array<Sample>>(collectors.map((c) => [c.name, []]))
  const push = (collector: string, sample: Sample) => samples.get(collector)?.push(sample)

  for (let run = 1; run <= options.runs; run++) {
    const { result, attempts } = yield* request(url)
    if (Result.isFailure(result)) {
      for (const c of collectors) push(c.name, failedSample(run, attempts, result.failure))
      continue
    }
    const page = result.success
    const ctx: RunContext = { page, runIndex: run, label: options.label, fetch: fetchPage }
    const cache = cacheStatus(page)
    for (const collector of collectors) {
      const collected = yield* Effect.result(collector.collect(url, ctx))
      push(
        collector.name,
        Result.isSuccess(collected)
          ? { run, attempts, cache, ok: true, metrics: collected.success }
          : { ...failedSample(run, attempts, collected.failure), cache },
      )
    }
  }

  return collectors.map((c): CollectorResult => {
    const list = samples.get(c.name) ?? []
    const ok = list.filter((s) => s.ok)
    return {
      url,
      collector: c.name,
      metrics: aggregate(list),
      samples: list,
      error: ok.length > 0 ? null : (list.find((s) => s.error)?.error?.message ?? "no successful run"),
    }
  })
})

/**
 * Measures every URL with bounded concurrency. Never fails because of a URL or collector:
 * those failures end up in the results. `onUrl` runs as soon as a URL is done (e.g. to store it),
 * and only its own errors can fail the whole effect.
 */
export const runUrls = <E, R, RC = never>(
  options: RunOptions,
  collectors: ReadonlyArray<Collector<RC>>,
  onUrl: (results: ReadonlyArray<CollectorResult>) => Effect.Effect<void, E, R>,
): Effect.Effect<ReadonlyArray<CollectorResult>, E, R | RC | PageFetcher> =>
  Effect.forEach(options.urls, (url) => measureUrl(url, options, collectors).pipe(Effect.tap(onUrl)), {
    concurrency: options.concurrency,
  }).pipe(Effect.map((perUrl) => perUrl.flat()))
