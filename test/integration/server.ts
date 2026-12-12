import { readFileSync } from "node:fs"
import http from "node:http"
import type { AddressInfo } from "node:net"
import zlib from "node:zlib"

const pageHtml = readFileSync(
  new URL("../../packages/collectors/test/fixtures/nuxt-page.html", import.meta.url),
  "utf8",
)
const payloadJson = JSON.stringify([{ data: 1 }, { "product-list": 2 }, ["sneaker", "pumps"]])

export interface FixtureServer {
  readonly url: string
  /** Extra bytes appended to the page, to simulate a regression between runs. */
  padding: number
  readonly hits: Map<string, number>
  /** Request headers of the last request to `/`. */
  readonly lastHeaders: () => http.IncomingHttpHeaders
  readonly close: () => Promise<void>
}

/**
 * Local stand-in for a Fastly-fronted Nuxt site:
 *   /              Nuxt page, brotli, x-cache MISS then HIT
 *   /de/_payload.json  extracted payload referenced by the page
 *   /flaky         503 on its first request, 200 afterwards
 *   /hang          never answers (exercises the timeout)
 *   /missing       404
 */
export const startFixtureServer = async (): Promise<FixtureServer> => {
  const hits = new Map<string, number>()
  const state: { padding: number; lastHeaders: http.IncomingHttpHeaders } = { padding: 0, lastHeaders: {} }
  const server = http.createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname
    const count = (hits.get(path) ?? 0) + 1
    hits.set(path, count)
    switch (path) {
      case "/": {
        state.lastHeaders = req.headers
        const body = zlib.brotliCompressSync(pageHtml + `<!--${"x".repeat(state.padding)}-->`)
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-encoding": "br",
          "cache-control": "public, s-maxage=3600",
          "x-cache": count === 1 ? "MISS" : "HIT",
          "x-served-by": "cache-local-1",
          "surrogate-key": "page home",
          vary: "Accept-Encoding",
        })
        res.end(body)
        return
      }
      case "/de/_payload.json":
        res.writeHead(200, { "content-type": "application/json" })
        res.end(payloadJson)
        return
      case "/flaky":
        res.writeHead(count === 1 ? 503 : 200, { "content-type": "text/html" })
        res.end(count === 1 ? "unavailable" : "<html><body><p>ok</p></body></html>")
        return
      case "/hang":
        return // keep the socket open; the client must time out
      default:
        res.writeHead(404, { "content-type": "text/html" })
        res.end("<html><body>not found</body></html>")
    }
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    get padding() {
      return state.padding
    },
    set padding(value: number) {
      state.padding = value
    },
    hits,
    lastHeaders: () => state.lastHeaders,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
