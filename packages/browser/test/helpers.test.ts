import { readFileSync } from "node:fs"
import {
  type LhrLike,
  cumulativeLayoutShift,
  headersFor,
  isHydrationMismatch,
  lighthouseMetrics,
  networkSummary,
  totalBlockingTime,
} from "@perf-lab/browser"
import { describe, expect, it } from "@effect/vitest"
import { defaultRegression } from "@perf-lab/core"

describe("cumulativeLayoutShift", () => {
  it("takes the worst session window, not the sum of all shifts", () => {
    // Window 1: 0.1 + 0.1 (gap < 1 s). Window 2 starts after a 1.5 s gap: 0.15.
    const shifts = [
      { time: 100, value: 0.1 },
      { time: 600, value: 0.1 },
      { time: 2100, value: 0.15 },
    ]
    expect(cumulativeLayoutShift(shifts)).toBeCloseTo(0.2)
    expect(cumulativeLayoutShift([])).toBe(0)
  })

  it("closes a window after 5 s even without a gap", () => {
    const shifts = Array.from({ length: 12 }, (_, i) => ({ time: i * 900, value: 0.01 }))
    // 0 ms … 4500 ms fit in the first window (6 shifts); 5400 ms starts the next one.
    expect(cumulativeLayoutShift(shifts)).toBeCloseTo(0.06)
  })
})

describe("totalBlockingTime", () => {
  it("counts the part of long tasks beyond 50 ms after FCP", () => {
    const tasks = [
      { start: 0, duration: 200 }, // before FCP (100): only 100-200 counts → 100 - 50 = 50
      { start: 300, duration: 120 }, // 70
      { start: 500, duration: 40 }, // short: 0
    ]
    expect(totalBlockingTime(tasks, 100)).toBe(120)
    expect(totalBlockingTime(tasks, null)).toBe(150 + 70)
  })
})

describe("networkSummary", () => {
  it("sums transfer bytes per type and counts cross-origin and failed requests", () => {
    const summary = networkSummary(
      [
        { url: "https://shop.test/", type: "Document", status: 200, transferBytes: 1000, failed: false },
        { url: "https://shop.test/app.js", type: "Script", status: 200, transferBytes: 500, failed: false },
        { url: "https://cdn.other.test/lib.js", type: "Script", status: 200, transferBytes: 300, failed: false },
        { url: "https://shop.test/missing.png", type: "Image", status: 404, transferBytes: 50, failed: false },
        { url: "https://shop.test/api", type: "Fetch", status: 0, transferBytes: 0, failed: true },
        { url: "data:image/png;base64,AAAA", type: "Image", status: 200, transferBytes: 0, failed: false },
      ],
      "https://shop.test/",
    )
    expect(summary).toEqual({
      requests: 5,
      crossOriginRequests: 1,
      failedRequests: 2,
      transferBytes: 1850,
      jsTransferBytes: 800,
      cssTransferBytes: 0,
      imageTransferBytes: 50,
      fontTransferBytes: 0,
      fetchTransferBytes: 0,
    })
  })
})

describe("isHydrationMismatch", () => {
  it("recognizes Vue's production and development messages", () => {
    expect(isHydrationMismatch("Hydration completed but contains mismatches.")).toBe(true)
    expect(isHydrationMismatch("[Vue warn]: Hydration node mismatch:")).toBe(true)
    expect(isHydrationMismatch("Failed to load resource")).toBe(false)
  })
})

describe("headersFor", () => {
  const extra = headersFor("https://staging.shop.test/de", { authorization: "Basic x" })

  it("sends the extra headers to the measured origin only", () => {
    expect(extra("https://staging.shop.test/_nuxt/app.js")).toEqual({ authorization: "Basic x" })
    expect(extra("https://www.googletagmanager.com/gtm.js")).toBeUndefined()
    expect(extra("http://staging.shop.test/")).toBeUndefined() // other scheme = other origin
    expect(extra("https://cdn.staging.shop.test/x.png")).toBeUndefined()
  })

  it("is a no-op without headers", () => {
    expect(headersFor("https://shop.test/", {})("https://shop.test/")).toBeUndefined()
  })
})

describe("lighthouseMetrics", () => {
  const lhr: LhrLike = JSON.parse(readFileSync(new URL("./fixtures/lhr.json", import.meta.url), "utf8"))

  it("maps scores to 0-100 and reads the audits", () => {
    expect(lighthouseMetrics(lhr, "mobile")).toEqual({
      performanceScore: 93,
      accessibilityScore: 94,
      bestPracticesScore: 92,
      seoScore: 82,
      fcpMs: 750.5,
      lcpMs: 1200.25,
      tbtMs: 34,
      cls: 0.16,
      speedIndexMs: 800,
      interactiveMs: 1434.5,
      ttfbMs: 12,
      renderBlockingMs: 149,
      mainThreadMs: 244.2,
      jsBootupMs: 84.7,
      totalBytes: 108916,
      unusedJsBytes: 20480,
      unusedCssBytes: 0,
      requests: 4,
      domNodes: 6,
      preset: "mobile",
      lighthouseVersion: "13.7.0",
    })
  })

  it("has a timing threshold for every *Ms metric (5% would flag noise)", () => {
    const timings = Object.keys(lighthouseMetrics(lhr, "mobile")).filter((m) => m.endsWith("Ms"))
    expect(timings.filter((m) => defaultRegression.metrics[`lighthouse.${m}`] === undefined)).toEqual([])
  })

  it("leaves out what the report does not have", () => {
    const metrics = lighthouseMetrics(
      { lighthouseVersion: "13.7.0", categories: { performance: { score: null } }, audits: {} },
      "desktop",
    )
    expect(metrics).toEqual({ preset: "desktop", lighthouseVersion: "13.7.0" })
  })
})

describe("devcontainer", () => {
  it("installs Chromium's system libraries for the pinned Playwright version", () => {
    const dockerfile = readFileSync(new URL("../../../.devcontainer/Dockerfile", import.meta.url), "utf8")
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
      dependencies: Record<string, string>
    }
    expect(dockerfile).toContain(`ARG PLAYWRIGHT_VERSION=${pkg.dependencies["playwright-core"]}`)
  })
})
