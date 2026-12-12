import { promisify } from "node:util"
import zlib from "node:zlib"

const gzip = promisify(zlib.gzip)
const brotli = promisify(zlib.brotliCompress)

// Compression runs on libuv's thread pool (async zlib), so measuring one page does not
// block the event loop while other URLs are being fetched concurrently.

/** gzip at level 9: the size a well-configured origin or CDN would serve. */
export const gzipSize = async (data: Uint8Array): Promise<number> => (await gzip(data, { level: 9 })).byteLength

/** Brotli at quality 11 (maximum), the usual setting for static or edge-compressed HTML. */
export const brotliSize = async (data: Uint8Array): Promise<number> =>
  (
    await brotli(data, {
      params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: data.byteLength,
      },
    })
  ).byteLength

export const byteLength = (text: string): number => Buffer.byteLength(text, "utf8")
