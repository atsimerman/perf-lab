import { Store } from "@perf-lab/store"
import { Console, Effect, Schema } from "effect"
import { Command, Flag } from "effect/cli"
import { color, formatDate, table } from "../format.ts"
import { type PgLayer, jsonFlag, printJson, reportErrors, storeLayer } from "../output.ts"

const config = {
  limit: Flag.Int("limit").pipe(
    Flag.withSchema(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
    Flag.withDefault(20),
  ),
  json: jsonFlag,
} as const

const handler = (pg: PgLayer) =>
  Effect.fn("command.list")(
    function* (input: Command.Command.Config.Infer<typeof config>) {
      const runs = yield* (yield* Store).listRuns(input.limit)
      if (input.json) return yield* printJson(runs)
      if (runs.length === 0)
        return yield* Console.log("No runs yet. Start with: pnpm perf-lab run <url> --label <name>")
      yield* Console.log(
        table(
          [
            { header: "id", align: "right" },
            { header: "label" },
            { header: "commit" },
            { header: "created (UTC)" },
            { header: "urls", align: "right" },
            { header: "failures", align: "right" },
            { header: "" },
          ],
          runs.map((r) => [
            String(r.id),
            r.label,
            r.commitSha?.slice(0, 8) ?? "",
            formatDate(r.createdAt),
            String(r.urls),
            r.failures > 0 ? { text: String(r.failures), color: "red" as const } : "0",
            r.finishedAt === null ? color("yellow", "unfinished") : "",
          ]),
        ),
      )
    },
    (effect, input) => effect.pipe(Effect.provide(storeLayer(pg)), reportErrors(input.json)),
  )

export const listCommand = (pg: PgLayer) =>
  Command.make("list", config, handler(pg)).pipe(Command.withDescription("List recent runs"))
