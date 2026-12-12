import { InputError } from "@perf-lab/core"
import { builtinCollectors } from "@perf-lab/collectors"
import type { Collector } from "@perf-lab/core"
import { Effect, FileSystem, Option } from "effect"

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
