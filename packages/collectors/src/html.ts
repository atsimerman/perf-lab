import { CollectorError, type Collector, messageOf } from "@perf-lab/core"
import { Effect } from "effect"
import { type HTMLElement, NodeType, type Node, parse } from "node-html-parser"
import { brotliSize, byteLength, gzipSize } from "./compress.ts"

/** Parses HTML keeping the raw text of <script> and <style>, which we need to measure. */
export const parseHtml = (text: string): HTMLElement =>
  parse(text, { comment: false, blockTextElements: { script: true, style: true, noscript: true, pre: true } })

const countElements = (node: Node): number =>
  node.childNodes.reduce(
    (sum, child) => sum + (child.nodeType === NodeType.ELEMENT_NODE ? 1 : 0) + countElements(child),
    0,
  )

/** Pure, synchronous part of the html collector (easy to test against fixtures). */
export const htmlStructure = (root: HTMLElement) => {
  const scripts = root.querySelectorAll("script")
  const inlineScripts = scripts.filter((s) => s.getAttribute("src") === undefined)
  const styles = root.querySelectorAll("style")
  return {
    domNodes: countElements(root),
    inlineScriptBytes: inlineScripts.reduce((sum, s) => sum + byteLength(s.rawText), 0),
    inlineScriptCount: inlineScripts.length,
    inlineStyleBytes: styles.reduce((sum, s) => sum + byteLength(s.rawText), 0),
    linkTags: root.querySelectorAll("link").length,
    scriptTags: scripts.length,
  }
}

export const html: Collector = {
  name: "html",
  collect: Effect.fn("collect.html")(function* (url, ctx) {
    const fail = (cause: unknown) => new CollectorError({ collector: "html", url, message: messageOf(cause), cause })
    const { page } = ctx
    const structure = yield* Effect.try({
      try: () => htmlStructure(parseHtml(Buffer.from(page.body).toString("utf8"))),
      catch: fail,
    })
    const [gzipBytes, brotliBytes] = yield* Effect.tryPromise({
      try: () => Promise.all([gzipSize(page.body), brotliSize(page.body)]),
      catch: fail,
    })
    return {
      rawBytes: page.body.byteLength,
      transferBytes: page.transferBytes,
      gzipBytes,
      brotliBytes,
      ttfbMs: page.timing.ttfbMs,
      totalMs: page.timing.totalMs,
      ...structure,
    }
  }),
}
