import { type BudgetConfig, BudgetConfigError, emptyBudgetConfig, parseBudgetConfig } from "@perf-lab/core"
import { Effect, FileSystem, Option } from "effect"

export const DEFAULT_BUDGETS_FILE = "perf-budgets.json"

/**
 * An explicit path must exist. Without one, `defaultPath` is used when present, otherwise
 * there are no budgets and the default regression thresholds apply.
 */
export const loadBudgets = Effect.fn("loadBudgets")(function* (
  explicit: Option.Option<string>,
  defaultPath: string = DEFAULT_BUDGETS_FILE,
) {
  const fs = yield* FileSystem.FileSystem
  const path = Option.getOrElse(explicit, () => defaultPath)
  const exists = yield* fs.exists(path).pipe(Effect.orElseSucceed(() => false))
  if (!exists) {
    if (Option.isSome(explicit)) return yield* new BudgetConfigError({ path, message: "file not found" })
    return emptyBudgetConfig
  }
  const text = yield* fs
    .readFileString(path)
    .pipe(Effect.mapError((error) => new BudgetConfigError({ path, message: error.message })))
  return yield* parseBudgetConfig(path, text)
}) satisfies (
  explicit: Option.Option<string>,
  defaultPath?: string,
) => Effect.Effect<BudgetConfig, BudgetConfigError, FileSystem.FileSystem>
