/**
 * Collector metadata without the implementations, so `compare` (CLI and UI) can classify
 * browser metrics without importing Playwright or Lighthouse.
 */
import type { CollectorInfo } from "@perf-lab/core"

export const browserInfo = {
  name: "browser",
  neutralMetrics: ["status"],
} as const satisfies CollectorInfo

export const LIGHTHOUSE_CATEGORIES = {
  performance: "performanceScore",
  accessibility: "accessibilityScore",
  "best-practices": "bestPracticesScore",
  seo: "seoScore",
} as const

export const lighthouseInfo = {
  name: "lighthouse",
  higherIsBetter: Object.values(LIGHTHOUSE_CATEGORIES),
} as const satisfies CollectorInfo

export const browserCollectorInfo: ReadonlyArray<CollectorInfo> = [browserInfo, lighthouseInfo]
