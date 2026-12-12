import { InputError } from "@perf-lab/core"
import { Store } from "@perf-lab/store"
import { Console, Effect, Option } from "effect"
import { Argument, Command } from "effect/cli"
import { color, formatAggregate, formatDate, table } from "../format.ts"
import { type PgLayer, jsonFlag, printJson, reportErrors, storeLayer } from "../output.ts"

const config = {
  runId: Argument.Int("runId"),
  json: jsonFlag,
} as const

const handler = (pg: PgLayer) =>
  Effect.fn("command.show")(
    function* (input: Command.Command.Config.Infer<typeof config>) {
      const store = yield* Store
      const run = yield* store.getRun(input.runId).pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.fail(new InputError({ message: `run #${input.runId} not found` })),
            onSome: Effect.succeed,
          }),
        ),
      )
      const results = yield* store.getResults(run.id)
      if (input.json) return yield* printJson({ run, results })

      yield* Console.log(
        color("bold", `Run #${run.id} ${run.label}`) +
          color(
            "dim",
            `  ${formatDate(run.createdAt)}  commit ${run.commitSha ?? "-"}  ${run.toolVersion}  UA "${run.userAgent}"`,
          ),
      )
      for (const url of new Set(results.map((r) => r.url))) {
        const rows = results
          .filter((r) => r.url === url)
          .flatMap((r) =>
            r.error !== null
              ? [[`${r.collector}`, { text: `error: ${r.error}`, color: "red" as const }]]
              : Object.entries(r.metrics)
                  .toSorted(([x], [y]) => x.localeCompare(y))
                  .map(([name, value]) => [`${r.collector}.${name}`, formatAggregate(name, value)]),
          )
        const caches = results
          .find((r) => r.url === url)
          ?.samples.map((s) => s.cache || "-")
          .join(", ")
        yield* Console.log(`\n${color("bold", url)}  ${color("dim", `cache per run: ${caches ?? "-"}`)}`)
        yield* Console.log(table([{ header: "metric" }, { header: "median (min–max)" }], rows, "  "))
      }
    },
    (effect, input) => effect.pipe(Effect.provide(storeLayer(pg)), reportErrors(input.json)),
  )

export const showCommand = (pg: PgLayer) =>
  Command.make("show", config, handler(pg)).pipe(Command.withDescription("Show the results of one run"))
