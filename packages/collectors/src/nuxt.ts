import { CollectorError, type Collector, messageOf } from "@perf-lab/core"
import { Effect, Option, Schema } from "effect"
import type { HTMLElement } from "node-html-parser"
import { brotliSize, byteLength } from "./compress.ts"
import { parseHtml } from "./html.ts"

/** `undefined` for invalid JSON, so callers never deal with exceptions. */
const parseJson = (text: string): unknown =>
  Option.getOrUndefined(Schema.decodeOption(Schema.fromJsonString(Schema.Unknown))(text))

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * Nuxt serializes its payload with devalue: a flat array where index 0 is the root and
 * object values are indices into the array. Reactive wrappers are encoded as
 * `["ShallowReactive", index]`; `deref` follows those to the plain value.
 */
const deref = (table: ReadonlyArray<unknown>, index: unknown): unknown => {
  let value: unknown = typeof index === "number" ? table[index] : undefined
  for (let hops = 0; hops < 5; hops++) {
    if (Array.isArray(value) && value.length === 2 && typeof value[0] === "string" && typeof value[1] === "number") {
      value = table[value[1]]
    } else {
      break
    }
  }
  return value
}

/** Number of flat entries and number of `useAsyncData`/`useFetch` keys under `data`. */
export const payloadShape = (json: string): { readonly entries: number; readonly dataKeys: number } => {
  const table = parseJson(json)
  if (!Array.isArray(table)) return { entries: 0, dataKeys: 0 }
  const root = table[0]
  const data = isRecord(root) ? deref(table, root["data"]) : undefined
  return { entries: table.length, dataKeys: isRecord(data) ? Object.keys(data).length : 0 }
}

/** `_payload.json` URL as referenced by the page (preload/import), else Nuxt's convention. */
export const payloadUrl = (root: HTMLElement, pageUrl: string): string => {
  const html = root.toString()
  const referenced = /["']([^"'\s]*\/_payload\.json[^"'\s]*)["']/.exec(html)?.[1]
  if (referenced) return new URL(referenced, pageUrl).href
  const url = new URL(pageUrl)
  url.pathname = `${url.pathname.replace(/\/$/, "")}/_payload.json`
  url.search = ""
  return url.href
}

/** Pure part of the nuxt collector, from the parsed document. */
export const nuxtInline = (root: HTMLElement) => {
  const data = root.querySelector("script#__NUXT_DATA__")?.rawText ?? ""
  const configScript = root
    .querySelectorAll("script")
    .find((s) => s.getAttribute("src") === undefined && s.rawText.includes("window.__NUXT__"))
  const shape = payloadShape(data)
  return {
    nuxtData: data,
    metrics: {
      nuxtDataBytes: byteLength(data),
      payloadEntries: shape.entries,
      payloadDataKeys: shape.dataKeys,
      nuxtConfigPresent: configScript !== undefined,
      nuxtConfigBytes: configScript ? byteLength(configScript.rawText) : 0,
    },
  }
}

export const nuxt: Collector = {
  name: "nuxt",
  collect: Effect.fn("collect.nuxt")(function* (url, ctx) {
    const fail = (cause: unknown) => new CollectorError({ collector: "nuxt", url, message: messageOf(cause), cause })
    const root = yield* Effect.try({ try: () => parseHtml(Buffer.from(ctx.page.body).toString("utf8")), catch: fail })
    const inline = yield* Effect.try({ try: () => nuxtInline(root), catch: fail })
    const nuxtDataBrotliBytes = yield* Effect.tryPromise({
      try: () => (inline.nuxtData === "" ? Promise.resolve(0) : brotliSize(Buffer.from(inline.nuxtData, "utf8"))),
      catch: fail,
    })
    // 404 or non-JSON just means the page has no extracted payload; network errors are real failures.
    const payload = yield* ctx
      .fetch(payloadUrl(root, url), { headers: { accept: "application/json" } })
      .pipe(Effect.mapError(fail))
    const payloadText = Buffer.from(payload.body).toString("utf8")
    const payloadJsonExists = payload.status === 200 && parseJson(payloadText) !== undefined
    return {
      ...inline.metrics,
      nuxtDataBrotliBytes,
      payloadJsonExists,
      payloadJsonBytes: payloadJsonExists ? payload.body.byteLength : 0,
    }
  }),
}
