import type { Collector } from "@perf-lab/core"
import { browser } from "./browser.ts"
import type { Chromium } from "./chromium.ts"
import { lighthouse } from "./lighthouse.ts"

export { browser } from "./browser.ts"
export { BrowserError, Chromium, type ChromiumOptions, headersFor } from "./chromium.ts"
export { browserCollectorInfo, browserInfo, lighthouseInfo } from "./info.ts"
export { type LhrLike, type LighthousePreset, LighthouseSettings, lighthouse, lighthouseMetrics } from "./lighthouse.ts"
export * from "./vitals.ts"

/** Opt-in collectors (`--collectors browser,lighthouse`): they need Chromium and take seconds per run. */
export const browserCollectors: ReadonlyArray<Collector<Chromium>> = [browser, lighthouse]
