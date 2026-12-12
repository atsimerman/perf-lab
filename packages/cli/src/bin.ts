#!/usr/bin/env node
import { NodeRuntime, NodeServices } from "@effect/platform-node"
import { PgLive } from "@perf-lab/store"
import { Cause, Console, Effect } from "effect"
import { Command } from "effect/cli"
import { exitCodeFor, makeCli } from "./main.ts"
import { VERSION } from "./version.ts"

Command.run(makeCli(PgLive), { version: VERSION }).pipe(
  // Typed failures are printed by the commands themselves; only print defects here.
  Effect.tapCause((cause) => (Cause.hasDies(cause) ? Console.error(Cause.pretty(cause)) : Effect.void)),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain({
    disableErrorReporting: true,
    teardown: (exit, onExit) => onExit(exitCodeFor(exit)),
  }),
)
