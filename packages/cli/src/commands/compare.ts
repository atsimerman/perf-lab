import { neutralMetrics, builtinCollectors } from "@perf-lab/collectors"
import {
  type BudgetViolation,
  ChecksFailed,
  type Comparison,
  InputError,
  type MetricDiff,
  checkBudgets,
  compareRuns,
} from "@perf-lab/core"
import { Store } from "@perf-lab/store"
import { Console, Effect, Option, Schema } from "effect"
import { Argument, Command, Flag } from "effect/cli"
import { color, formatDate, formatDelta, formatPct, formatValue, table } from "../format.ts"
import { loadBudgets } from "../inputs.ts"
import { type PgLayer, jsonFlag, printJson, reportErrors, storeLayer } from "../output.ts"

export const printViolations = (violations: ReadonlyArray<BudgetViolation>) =>
  violations.length === 0
    ? Effect.void
    : Console.log(
        [
          color("red", color("bold", `Budget violations (${violations.length})`)),
          table(
            [{ header: "url" }, { header: "metric" }, { header: "actual", align: "right" }, { header: "rule" }],
            violations.map((v) => [
              v.url,
              v.metric,
              { text: formatValue(v.metric, v.actual), color: "red" },
              `${v.rule} ${formatValue(v.metric, v.expected)}  (${v.pattern})`,
            ]),
            "  ",
          ),
        ].join("\n"),
      )

const statusCell = (m: MetricDiff) => {
  switch (m.status) {
    case "regression":
      return { text: "▲ regression", color: "red" as const }
    case "improvement":
      return { text: "▼ improvement", color: "green" as const }
    case "changed":
    case "added":
    case "removed":
      return { text: m.status, color: "yellow" as const }
    case "unchanged":
      return ""
  }
}

/** Only metrics that moved, unless `--all`: identical values add nothing to a diff. */
const visible = (all: boolean) => (m: MetricDiff) =>
  all || m.status !== "unchanged" || (m.delta !== null && m.delta !== 0)

const renderComparison = (comparison: Comparison, all: boolean) =>
  comparison.urls.map((u) => {
    const title = u.urlA === u.urlB ? u.urlA : `${u.key}  ${color("dim", `${u.urlA} → ${u.urlB}`)}`
    const shown = u.metrics.filter(visible(all))
    const hidden = u.metrics.length - shown.length
    if (shown.length === 0)
      return `${color("bold", title)}
  ${color("dim", `all ${hidden} metrics identical`)}`
    return [
      color("bold", title),
      table(
        [
          { header: "metric" },
          { header: "A", align: "right" },
          { header: "B", align: "right" },
          { header: "Δ", align: "right" },
          { header: "Δ%", align: "right" },
          { header: "" },
        ],
        shown.map((m) => [
          m.metric,
          formatValue(m.metric, m.a),
          formatValue(m.metric, m.b),
          m.delta === 0 ? "" : formatDelta(m.metric, m.delta),
          m.delta === 0 ? "" : formatPct(m.deltaPct),
          statusCell(m),
        ]),
        "  ",
      ),
      ...(hidden > 0 ? [color("dim", `  ${hidden} identical metric(s) hidden (--all shows them)`)] : []),
    ].join("\n")
  })

const config = {
  runA: Argument.Int("runIdA").pipe(Argument.withDescription("Baseline run")),
  runB: Argument.Int("runIdB").pipe(Argument.withDescription("Run to compare against the baseline")),
  threshold: Flag.Finite("threshold").pipe(
    Flag.withSchema(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
    Flag.withDescription("Default regression threshold in % (overrides the budgets file)"),
    Flag.optional,
  ),
  budgets: Flag.String("budgets").pipe(
    Flag.withDescription("Budgets file (default: ./perf-budgets.json if present)"),
    Flag.optional,
  ),
  all: Flag.Boolean("all").pipe(Flag.withDefault(false), Flag.withDescription("Also list identical metrics")),
  failOnRegression: Flag.Boolean("fail-on-regression").pipe(
    Flag.withDefault(false),
    Flag.withDescription("Exit 1 when B regresses or violates a budget"),
  ),
  json: jsonFlag,
} as const

type Input = Command.Command.Config.Infer<typeof config>

const handler = (pg: PgLayer) =>
  Effect.fn("command.compare")(
    function* (input: Input) {
      const store = yield* Store
      const loadRun = (id: number) =>
        store.getRun(id).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.fail(new InputError({ message: `run #${id} not found` })),
              onSome: Effect.succeed,
            }),
          ),
        )
      const [runA, runB] = yield* Effect.all([loadRun(input.runA), loadRun(input.runB)])
      const [resultsA, resultsB] = yield* Effect.all([store.getResults(runA.id), store.getResults(runB.id)])
      const budgets = yield* loadBudgets(input.budgets)
      const regression = Option.match(input.threshold, {
        onNone: () => budgets.regression,
        onSome: (pct) => ({ ...budgets.regression, default: { ...budgets.regression.default, pct } }),
      })
      const comparison = compareRuns(resultsA, resultsB, {
        regression,
        neutralMetrics: neutralMetrics(builtinCollectors),
      })
      const violations = checkBudgets(resultsB, budgets.budgets)

      if (input.json) {
        yield* printJson({ runA, runB, comparison, budgetViolations: violations })
      } else {
        const describe = (r: typeof runA) =>
          `#${r.id} ${r.label}${r.commitSha ? `@${r.commitSha.slice(0, 8)}` : ""} (${formatDate(r.createdAt)})`
        yield* Console.log(`${color("bold", "A")} ${describe(runA)}  →  ${color("bold", "B")} ${describe(runB)}\n`)
        yield* Console.log(renderComparison(comparison, input.all).join("\n\n"))
        if (comparison.onlyInA.length > 0)
          yield* Console.log(color("yellow", `\nOnly in A: ${comparison.onlyInA.join(", ")}`))
        if (comparison.onlyInB.length > 0)
          yield* Console.log(color("yellow", `Only in B: ${comparison.onlyInB.join(", ")}`))
        yield* printViolations(violations)
        const summary = `${comparison.regressions} regression(s), ${comparison.improvements} improvement(s), ${violations.length} budget violation(s)`
        yield* Console.log(
          `\n${comparison.regressions + violations.length > 0 ? color("red", summary) : color("green", summary)}`,
        )
      }

      if (input.failOnRegression && comparison.regressions + violations.length > 0) {
        return yield* new ChecksFailed({
          regressions: comparison.regressions,
          budgetViolations: violations.length,
          message: `${comparison.regressions} regression(s), ${violations.length} budget violation(s)`,
        })
      }
    },
    (effect, input) => effect.pipe(Effect.provide(storeLayer(pg)), reportErrors(input.json)),
  )

export const compareCommand = (pg: PgLayer) =>
  Command.make("compare", config, handler(pg)).pipe(
    Command.withDescription("Per-URL, per-metric diff of run B against run A (URLs matched by path)"),
  )
