import diagnosticsChannel from "node:diagnostics_channel"
import type { TLSSocket } from "node:tls"
import { promisify } from "node:util"
import zlib from "node:zlib"
import { Context, Effect, Layer } from "effect"
import { Agent, type Dispatcher, request } from "undici"
import { FetchError, type TimeoutError, messageOf } from "./errors.ts"
import type { FetchInit, PageResponse } from "./types.ts"

export interface FetcherOptions {
  /** Extra request headers (lower-cased names), e.g. auth or cache-bypass. */
  readonly headers: Readonly<Record<string, string>>
  readonly userAgent: string
}

export interface PageFetcherShape {
  /** One attempt, no timeout and no retries: the runner adds those (see `runner.ts`). */
  readonly fetchPage: (url: string, init?: FetchInit) => Effect.Effect<PageResponse, FetchError | TimeoutError>
}

const gunzip = promisify(zlib.gunzip)
const inflate = promisify(zlib.inflate)
const brotliDecompress = promisify(zlib.brotliDecompress)
const zstdDecompress = promisify(zlib.zstdDecompress)

const decode = (encoding: string, body: Buffer): Promise<Buffer> => {
  switch (encoding) {
    case "":
    case "identity":
      return Promise.resolve(body)
    case "br":
      return brotliDecompress(body)
    case "gzip":
    case "x-gzip":
      return gunzip(body)
    case "deflate":
      return inflate(body)
    case "zstd":
      return zstdDecompress(body)
    default:
      return Promise.reject(new Error(`unsupported content-encoding "${encoding}"`))
  }
}

const normalizeHeaders = (headers: Dispatcher.ResponseData["headers"]): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined) continue
    out[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : value
  }
  return out
}

/**
 * Records the negotiated protocol per origin. undici publishes every new connection on
 * this channel; for TLS the ALPN result tells HTTP/2 from HTTP/1.1.
 */
const trackAlpn = Effect.acquireRelease(
  Effect.sync(() => {
    const protocols = new Map<string, PageResponse["httpVersion"]>()
    const onConnected = (message: unknown) => {
      const { connectParams, socket } = message as {
        connectParams: { protocol: string; host: string }
        socket: Partial<TLSSocket>
      }
      const alpn = socket.alpnProtocol
      const version =
        connectParams.protocol === "http:" ? "1.1" : alpn === "h2" ? "2" : alpn === "http/1.1" ? "1.1" : "unknown"
      protocols.set(`${connectParams.protocol}//${connectParams.host}`, version)
    }
    diagnosticsChannel.subscribe("undici:client:connected", onConnected)
    return { protocols, onConnected }
  }),
  ({ onConnected }) => Effect.sync(() => diagnosticsChannel.unsubscribe("undici:client:connected", onConnected)),
)

const make = Effect.fn("PageFetcher.make")(function* (options: FetcherOptions) {
  const agent = yield* Effect.acquireRelease(
    Effect.sync(() => new Agent({ allowH2: true })),
    (a) => Effect.promise(() => a.close()),
  )
  const { protocols } = yield* trackAlpn
  const baseHeaders = { "accept-encoding": "br, gzip", "user-agent": options.userAgent, ...options.headers }

  const fetchPage = Effect.fn("PageFetcher.fetchPage")(function* (url: string, init?: FetchInit) {
    const fail = (cause: unknown) => new FetchError({ url, message: messageOf(cause), cause })
    const start = performance.now()
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        request(url, { dispatcher: agent, method: "GET", headers: { ...baseHeaders, ...init?.headers }, signal }),
      catch: fail,
    })
    const ttfbMs = performance.now() - start
    const raw = Buffer.from(yield* Effect.tryPromise({ try: () => response.body.arrayBuffer(), catch: fail }))
    const totalMs = performance.now() - start
    const headers = normalizeHeaders(response.headers)
    const body = yield* Effect.tryPromise({
      try: () => decode((headers["content-encoding"] ?? "").trim().toLowerCase(), raw),
      catch: fail,
    })
    const origin = URL.parse(url)?.origin ?? ""
    return {
      url,
      status: response.statusCode,
      headers,
      body,
      transferBytes: raw.byteLength,
      httpVersion: protocols.get(origin) ?? "unknown",
      timing: { ttfbMs, totalMs },
    } satisfies PageResponse
  })

  return { fetchPage } satisfies PageFetcherShape
})

/** Performs single HTTP requests. Scoped: the connection pool lives as long as the layer. */
export class PageFetcher extends Context.Service<PageFetcher, PageFetcherShape>()("perf-lab/PageFetcher") {
  /** Real network access through undici (HTTP/2 when the server offers it). */
  static readonly layer = (options: FetcherOptions) => Layer.effect(PageFetcher, make(options))

  /** For tests: answers every request with `handler`. */
  static readonly stub = (handler: PageFetcherShape["fetchPage"]) => Layer.succeed(PageFetcher, { fetchPage: handler })
}
