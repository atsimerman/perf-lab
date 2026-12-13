import { type Chromium, browserCollectors } from "@perf-lab/browser"
import { builtinCollectors } from "@perf-lab/collectors"
import { type Collector, InputError } from "@perf-lab/core"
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

/** Every collector `--collectors` accepts, in run order. */
export const allCollectors: ReadonlyArray<Collector<Chromium>> = [...builtinCollectors, ...browserCollectors]

/** Collectors that load the page in Chromium (slow; measured one at a time). */
export const usesBrowser = (collectors: ReadonlyArray<Collector<Chromium>>): boolean =>
  collectors.some((c) => browserCollectors.includes(c))

/**
 * `--collectors html,nuxt` → those collectors, in registry order. Without the flag: the
 * HTTP collectors only; the browser ones are opt-in.
 */
export const selectCollectors = (
  names: Option.Option<string>,
): Effect.Effect<ReadonlyArray<Collector<Chromium>>, InputError> => {
  if (Option.isNone(names)) return Effect.succeed(builtinCollectors)
  const wanted = names.value
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n !== "")
  const unknown = wanted.filter((n) => !allCollectors.some((c) => c.name === n))
  if (unknown.length > 0) {
    const known = allCollectors.map((c) => c.name).join(", ")
    return Effect.fail(new InputError({ message: `unknown collector(s): ${unknown.join(", ")} (known: ${known})` }))
  }
  if (wanted.length === 0) return Effect.fail(new InputError({ message: "--collectors is empty" }))
  return Effect.succeed(allCollectors.filter((c) => wanted.includes(c.name)))
}
