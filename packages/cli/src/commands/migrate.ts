import { migrate } from "@perf-lab/store"
import { Console, Effect } from "effect"
import { Command } from "effect/cli"
import { type PgLayer, jsonFlag, printJson, reportErrors } from "../output.ts"

const config = { json: jsonFlag } as const

const handler = (pg: PgLayer) =>
  Effect.fn("command.migrate")(
    function* (input: Command.Command.Config.Infer<typeof config>) {
      const applied = yield* migrate
      if (input.json) return yield* printJson({ applied: applied.map(([id, name]) => ({ id, name })) })
      yield* Console.log(
        applied.length === 0
          ? "Database is up to date."
          : `Applied: ${applied.map(([id, name]) => `${id}_${name}`).join(", ")}`,
      )
    },
    (effect, input) => effect.pipe(Effect.provide(pg), reportErrors(input.json)),
  )

export const migrateCommand = (pg: PgLayer) =>
  Command.make("migrate", config, handler(pg)).pipe(Command.withDescription("Apply pending database migrations"))
