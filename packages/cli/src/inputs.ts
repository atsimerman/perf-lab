import { type BudgetConfig, InputError, emptyBudgetConfig, parseBudgetConfig, BudgetConfigError } from "@perf-lab/core"
import { builtinCollectors } from "@perf-lab/collectors"
import type { Collector } from "@perf-lab/core"
import { Effect, FileSystem, Option } from "effect"

export const DEFAULT_BUDGETS_FILE = "perf-budgets.json"

/**
 * An explicit `--budgets` path must exist. Without it, `./perf-budgets.json` is used when
 * present, otherwise there are no budgets and default regression thresholds apply.
 */
export const loadBudgets = Effect.fn("loadBudgets")(function* (explicit: Option.Option<string>) {
  const fs = yield* FileSystem.FileSystem
  const path = Option.getOrElse(explicit, () => DEFAULT_BUDGETS_FILE)
  const exists = yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false))
  if (!exists) {
    if (Option.isSome(explicit)) return yield* new BudgetConfigError({ path, message: "file not found" })
    return emptyBudgetConfig
  }
  const text = yield* fs
    .readFileString(path)
    .pipe(Effect.mapError((error) => new BudgetConfigError({ path, message: error.message })))
  return yield* parseBudgetConfig(path, text)
}) satisfies (explicit: Option.Option<string>) => Effect.Effect<BudgetConfig, BudgetConfigError, FileSystem.FileSystem>

/** One URL per line; blank lines and `#` comments are ignored. */
export const parseUrlList = (text: string): ReadonlyArray<string> =>
  text
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter((line) => line !== "")

export const readUrlFile = Effect.fn("readUrlFile")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem
  const text = yield* fs
    .readFileString(path)
    .pipe(Effect.mapError((error) => new InputError({ message: `cannot read ${path}: ${error.message}` })))
  const urls = parseUrlList(text)
  const invalid = urls.filter((url) => !/^https?:\/\//.test(url))
  if (invalid.length > 0) {
    return yield* new InputError({ message: `${path}: not an http(s) URL: ${invalid.join(", ")}` })
  }
  return urls
})

/** `--collectors html,nuxt` → those collectors, in registry order. */
export const selectCollectors = (names: Option.Option<string>): Effect.Effect<ReadonlyArray<Collector>, InputError> => {
  if (Option.isNone(names)) return Effect.succeed(builtinCollectors)
  const wanted = names.value
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n !== "")
  const unknown = wanted.filter((n) => !builtinCollectors.some((c) => c.name === n))
  if (unknown.length > 0) {
    const known = builtinCollectors.map((c) => c.name).join(", ")
    return Effect.fail(new InputError({ message: `unknown collector(s): ${unknown.join(", ")} (known: ${known})` }))
  }
  return Effect.succeed(builtinCollectors.filter((c) => wanted.includes(c.name)))
}
