import {
  type BudgetViolation,
  ChecksFailed,
  type CollectorResult,
  InputError,
  PageFetcher,
  type RunOptions,
  checkBudgets,
  isNumericAggregate,
  parseHeaderLine,
  redactHeaders,
  runUrls,
} from "@perf-lab/core"
import { Chromium, LighthouseSettings } from "@perf-lab/browser"
import { Store } from "@perf-lab/store"
import { Console, Duration, Effect, Option, Schema } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { color, formatValue, table } from "../format.ts"
import { readUrlFile, selectCollectors, usesBrowser } from "../inputs.ts"
import { loadBudgets } from "@perf-lab/reports"
import { type PgLayer, jsonFlag, printJson, reportErrors, storeLayer } from "../output.ts"
import { VERSION } from "../version.ts"
import { printViolations } from "./compare.ts"

const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
const NonNegativeInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const HttpUrl = Schema.String.check(Schema.isPattern(/^https?:\/\/\S+$/))
const HeaderLine = Schema.String.check(Schema.isPattern(/^[^:\s][^:]*:/))

const config = {
  urls: Argument.String("urls").pipe(
    Argument.withSchema(HttpUrl),
    Argument.variadic(),
    Argument.withDescription("URLs to measure (http/https)"),
  ),
  file: Flag.String("file").pipe(Flag.withDescription("File with one URL per line"), Flag.optional),
  runs: Flag.Int("runs").pipe(Flag.withSchema(PositiveInt), Flag.withDefault(3), Flag.withDescription("Runs per URL")),
  concurrency: Flag.Int("concurrency").pipe(
    Flag.withSchema(PositiveInt),
    Flag.withDefault(2),
    Flag.withDescription("URLs measured in parallel (runs of one URL stay sequential)"),
  ),
  label: Flag.String("label").pipe(Flag.withDescription("Run label, e.g. prod, staging, branch-x")),
  commit: Flag.String("commit").pipe(Flag.withDescription("Commit SHA to record"), Flag.optional),
  header: Flag.String("header").pipe(
    Flag.withSchema(HeaderLine),
    Flag.atLeast(0),
    Flag.withDescription('Extra request header "Name: value" (repeatable)'),
  ),
  userAgent: Flag.String("user-agent").pipe(
    Flag.withDescription(`User agent (default: perf-lab/${VERSION} for HTTP requests, the browser's own in Chromium)`),
    Flag.optional,
  ),
  warmup: Flag.Boolean("warmup").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Send one unrecorded request per URL first"),
  ),
  timeout: Flag.String("timeout").pipe(
    Flag.withSchema(Schema.DurationFromString),
    Flag.withDefault(Duration.seconds(15)),
    Flag.withDescription('Per-request timeout, e.g. "15 seconds"'),
  ),
  retries: Flag.Int("retries").pipe(Flag.withSchema(NonNegativeInt), Flag.withDefault(2)),
  collectors: Flag.String("collectors").pipe(
    Flag.withDescription(
      "Comma-separated, e.g. html,nuxt (default: html,headers,nuxt). Opt-in: browser, lighthouse (Chromium)",
    ),
    Flag.optional,
  ),
  lighthousePreset: Flag.Literals("lighthouse-preset", ["mobile", "desktop"]).pipe(
    Flag.withDefault("mobile"),
    Flag.withDescription("Lighthouse device and throttling preset"),
  ),
  budgets: Flag.String("budgets").pipe(
    Flag.withDescription("Budgets file (default: ./perf-budgets.json if present)"),
    Flag.optional,
  ),
  json: jsonFlag,
} as const

type Input = Command.Command.Config.Infer<typeof config>

const metric = (r: CollectorResult | undefined, name: string): string => {
  const value = r?.metrics[name]
  if (value === undefined) return "-"
  return formatValue(name, isNumericAggregate(value) ? value.median : value)
}

const printRunTable = (runId: number, results: ReadonlyArray<CollectorResult>) => {
  const urls = [...new Set(results.map((r) => r.url))]
  const browserColumns = results.some((r) => r.collector === "browser" || r.collector === "lighthouse")
  const rows = urls.map((url) => {
    const of = (collector: string) => results.find((r) => r.url === url && r.collector === collector)
    const html = of("html")
    const okRuns = (html ?? results.find((r) => r.url === url))?.samples.filter((s) => s.ok).length ?? 0
    const failed = results.some((r) => r.url === url && r.error !== null)
    const caches = [...new Set((html ?? results.find((r) => r.url === url))?.samples.map((s) => s.cache || "-"))].join(
      "/",
    )
    return [
      failed ? { text: url, color: "red" as const } : url,
      metric(of("headers"), "status"),
      caches,
      metric(html, "ttfbMs"),
      metric(html, "rawBytes"),
      metric(html, "brotliBytes"),
      metric(html, "domNodes"),
      metric(of("nuxt"), "nuxtDataBytes"),
      ...(browserColumns
        ? [metric(of("browser") ?? of("lighthouse"), "lcpMs"), metric(of("lighthouse"), "performanceScore")]
        : []),
      `${okRuns}/${(html ?? results.find((r) => r.url === url))?.samples.length ?? 0}`,
    ]
  })
  return Console.log(
    [
      color("bold", `Run #${runId}`) + color("dim", "  (medians)"),
      table(
        [
          { header: "url" },
          { header: "status", align: "right" },
          { header: "cache" },
          { header: "ttfb", align: "right" },
          { header: "raw", align: "right" },
          { header: "br", align: "right" },
          { header: "dom", align: "right" },
          { header: "nuxt data", align: "right" },
          ...(browserColumns
            ? [
                { header: "lcp", align: "right" as const },
                { header: "lh score", align: "right" as const },
              ]
            : []),
          { header: "ok", align: "right" },
        ],
        rows,
      ),
      ...results.filter((r) => r.error !== null).map((r) => color("red", `  ${r.collector} ${r.url}: ${r.error}`)),
    ].join("\n"),
  )
}

const handler = (pg: PgLayer) =>
  Effect.fn("command.run")(
    function* (input: Input) {
      const fromFile = Option.isSome(input.file) ? yield* readUrlFile(input.file.value) : []
      const urls = [...new Set([...input.urls, ...fromFile])]
      if (urls.length === 0)
        return yield* new InputError({ message: "no URLs given (pass them as arguments or use --file)" })
      const collectors = yield* selectCollectors(input.collectors)
      const budgets = yield* loadBudgets(input.budgets)
      const headers: Record<string, string> = {}
      for (const line of input.header) {
        const parsed = parseHeaderLine(line)
        if (parsed) headers[parsed[0]] = parsed[1]
      }

      const browser = usesBrowser(collectors)
      // Browser collectors measure one page at a time, and parallel HTTP requests would
      // compete with Chromium for CPU and skew its timings.
      const concurrency = browser ? 1 : input.concurrency
      if (browser && input.concurrency > 1 && !input.json) {
        yield* Console.error(color("dim", "browser collectors selected: measuring one URL at a time"))
      }
      const lighthouse = collectors.some((c) => c.name === "lighthouse")
      const userAgent = Option.getOrElse(input.userAgent, () => `perf-lab/${VERSION}`)

      const options: RunOptions = {
        urls,
        runs: input.runs,
        concurrency,
        label: input.label,
        warmup: input.warmup,
        timeout: input.timeout,
        retries: input.retries,
      }
      const store = yield* Store
      const runId = yield* store.createRun({
        label: input.label,
        commitSha: Option.getOrNull(input.commit),
        toolVersion: VERSION,
        userAgent,
        config: {
          urls,
          runs: options.runs,
          concurrency: options.concurrency,
          warmup: options.warmup,
          timeoutMs: Duration.toMillis(options.timeout),
          retries: options.retries,
          collectors: collectors.map((c) => c.name),
          headers: redactHeaders(headers),
          ...(browser ? { browserUserAgent: Option.getOrElse(input.userAgent, () => "browser default") } : {}),
          ...(lighthouse ? { lighthousePreset: input.lighthousePreset } : {}),
        },
      })
      const progress = (results: ReadonlyArray<CollectorResult>) =>
        input.json || results[0] === undefined ? Effect.void : Console.error(color("dim", `measured ${results[0].url}`))

      const results = yield* runUrls(options, collectors, (urlResults) =>
        store.saveResults(runId, urlResults).pipe(Effect.andThen(progress(urlResults))),
      ).pipe(
        Effect.provideService(LighthouseSettings, { preset: input.lighthousePreset }),
        Effect.provide([
          PageFetcher.layer({ headers, userAgent }),
          // Lazy: Chromium only starts if a browser collector runs.
          Chromium.layer({ headers, userAgent: Option.getOrUndefined(input.userAgent), timeout: input.timeout }),
        ]),
      )
      yield* store.finishRun(runId)

      const violations: ReadonlyArray<BudgetViolation> = checkBudgets(results, budgets.budgets)
      if (input.json) {
        yield* printJson({
          runId,
          label: input.label,
          commit: Option.getOrNull(input.commit),
          results,
          budgetViolations: violations,
        })
      } else {
        yield* printRunTable(runId, results)
        yield* printViolations(violations)
      }
      if (violations.length > 0) {
        return yield* new ChecksFailed({
          regressions: 0,
          budgetViolations: violations.length,
          message: `${violations.length} budget violation(s)`,
        })
      }
    },
    (effect, input) => effect.pipe(Effect.provide(storeLayer(pg)), reportErrors(input.json)),
  )

export const runCommand = (pg: PgLayer) =>
  Command.make("run", config, handler(pg)).pipe(
    Command.withDescription("Measure URLs, store the run and print a summary"),
  )
