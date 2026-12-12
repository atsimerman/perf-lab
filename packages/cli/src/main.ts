import { Cause, Exit, Result } from "effect"
import { Command } from "effect/cli"
import { compareCommand } from "./commands/compare.ts"
import { listCommand } from "./commands/list.ts"
import { migrateCommand } from "./commands/migrate.ts"
import { runCommand } from "./commands/run.ts"
import { showCommand } from "./commands/show.ts"
import type { PgLayer } from "./output.ts"
import { VERSION } from "./version.ts"

export type { PgLayer } from "./output.ts"

/** The command tree. The database layer is injected so tests can use a temp schema. */
export const makeCli = (pg: PgLayer) =>
  Command.make("perf-lab").pipe(
    Command.withDescription("Compare performance metrics of Nuxt pages across environments and commits"),
    Command.withSubcommands([runCommand(pg), listCommand(pg), showCommand(pg), compareCommand(pg), migrateCommand(pg)]),
  )

/** Runs the CLI with explicit argv (without node and script path). */
export const runCli = (pg: PgLayer) => Command.runWith(makeCli(pg), { version: VERSION })

/**
 * 0 success, 1 checks failed (budgets/regressions), 2 any other failure
 * (bad input, config, database), 130 interrupted.
 */
export const exitCodeFor = <E, A>(exit: Exit.Exit<A, E>): number => {
  if (Exit.isSuccess(exit)) return 0
  if (Cause.hasInterruptsOnly(exit.cause)) return 130
  const error = Cause.findError(exit.cause)
  const tag = Result.isSuccess(error) ? (error.success as { readonly _tag?: unknown })._tag : undefined
  return tag === "ChecksFailed" ? 1 : 2
}
