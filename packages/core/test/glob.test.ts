import { globToRegExp, matchesUrl, parseHeaderLine, redactHeaders, urlKey } from "@perf-lab/core"
import { describe, expect, it } from "@effect/vitest"

describe("glob", () => {
  it("* matches one segment, ** any depth", () => {
    expect(globToRegExp("/p/*").test("/p/shoe")).toBe(true)
    expect(globToRegExp("/p/*").test("/p/shoe/red")).toBe(false)
    expect(globToRegExp("/p/**").test("/p/shoe/red")).toBe(true)
    expect(globToRegExp("/").test("/")).toBe(true)
    expect(globToRegExp("/").test("/de")).toBe(false)
  })

  it("matches the pathname unless the pattern is a full URL", () => {
    expect(matchesUrl("/", "https://staging.example.com/")).toBe(true)
    expect(matchesUrl("/", "https://www.example.com/?utm=1")).toBe(true)
    expect(matchesUrl("https://www.example.com/**", "https://staging.example.com/a")).toBe(false)
    expect(matchesUrl("https://www.example.com/**", "https://www.example.com/a")).toBe(true)
  })

  it("urlKey keeps path and query, drops the host", () => {
    expect(urlKey("https://staging.example.com/a?b=1")).toBe("/a?b=1")
  })
})

describe("headers", () => {
  it("parses Name: value lines", () => {
    expect(parseHeaderLine("Authorization: Basic abc:def")).toEqual(["authorization", "Basic abc:def"])
    expect(parseHeaderLine("no-colon")).toBeUndefined()
    expect(parseHeaderLine(": value")).toBeUndefined()
  })

  it("redacts every value except known-safe headers", () => {
    expect(redactHeaders({ authorization: "Basic secret", "fastly-debug": "1", "cache-control": "no-cache" })).toEqual({
      authorization: "***",
      "fastly-debug": "***",
      "cache-control": "no-cache",
    })
  })
})
