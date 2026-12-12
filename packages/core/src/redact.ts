/** Headers whose values are never secrets and are useful to keep in the stored run config. */
const SAFE_HEADERS = new Set(["accept", "accept-encoding", "accept-language", "cache-control", "pragma", "user-agent"])

/** Keeps header names, masks every value that could carry a secret (auth, tokens, cookies). */
export const redactHeaders = (headers: Readonly<Record<string, string>>): Record<string, string> =>
  Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [name, SAFE_HEADERS.has(name.toLowerCase()) ? value : "***"]),
  )

/** Parses a `"Name: value"` header line. Returns undefined when there is no name. */
export const parseHeaderLine = (line: string): readonly [string, string] | undefined => {
  const index = line.indexOf(":")
  if (index <= 0) return undefined
  const name = line.slice(0, index).trim().toLowerCase()
  return name === "" ? undefined : [name, line.slice(index + 1).trim()]
}
