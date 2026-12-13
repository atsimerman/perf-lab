/**
 * Pure helpers of the `browser` collector, plus the two functions that run inside the page.
 * The in-page functions are serialized by Playwright, so they must not reference anything
 * outside their own body (no imports, no helpers).
 */

export interface Shift {
  readonly time: number
  readonly value: number
}

export interface LongTask {
  readonly start: number
  readonly duration: number
}

/** What the observers collect while the page loads (see `installObservers`). */
export interface PageObservations {
  readonly lcp: number | null
  readonly shifts: ReadonlyArray<Shift>
  readonly longTasks: ReadonlyArray<LongTask>
}

export interface PageVitals extends PageObservations {
  readonly ttfb: number | null
  readonly fcp: number | null
  readonly domContentLoaded: number | null
  readonly load: number | null
  readonly domNodes: number
}

/**
 * Cumulative Layout Shift as Core Web Vitals defines it: shifts are grouped into session
 * windows (gaps under 1 s, at most 5 s long) and the largest window counts.
 */
export const cumulativeLayoutShift = (shifts: ReadonlyArray<Shift>): number => {
  let worst = 0
  let current = 0
  let windowStart = Number.NEGATIVE_INFINITY
  let previous = Number.NEGATIVE_INFINITY
  for (const shift of shifts.toSorted((a, b) => a.time - b.time)) {
    if (shift.time - previous >= 1000 || shift.time - windowStart >= 5000) {
      current = 0
      windowStart = shift.time
    }
    current += shift.value
    previous = shift.time
    worst = Math.max(worst, current)
  }
  return worst
}

/**
 * The part of every long task beyond 50 ms, summed from first contentful paint until the
 * measurement ends. Lighthouse's TBT also stops at "time to interactive"; this does not.
 */
export const totalBlockingTime = (longTasks: ReadonlyArray<LongTask>, fcp: number | null): number =>
  longTasks
    .filter((task) => fcp === null || task.start + task.duration > fcp)
    .reduce((sum, task) => {
      const start = fcp === null ? task.start : Math.max(task.start, fcp)
      return sum + Math.max(0, task.start + task.duration - start - 50)
    }, 0)

export interface RequestRecord {
  readonly url: string
  /** CDP resource type: Document, Script, Stylesheet, Image, Font, Fetch, XHR, ... */
  readonly type: string
  readonly status: number
  readonly transferBytes: number
  readonly failed: boolean
}

const BYTES_BY_TYPE = {
  jsTransferBytes: ["Script"],
  cssTransferBytes: ["Stylesheet"],
  imageTransferBytes: ["Image"],
  fontTransferBytes: ["Font"],
  fetchTransferBytes: ["Fetch", "XHR"],
} as const

/** Request counts and bytes on the wire, per resource type, from the CDP network events. */
export const networkSummary = (requests: ReadonlyArray<RequestRecord>, targetUrl: string) => {
  const origin = URL.parse(targetUrl)?.origin
  const real = requests.filter((r) => /^https?:/.test(r.url))
  const sum = (list: ReadonlyArray<RequestRecord>) => list.reduce((total, r) => total + r.transferBytes, 0)
  const byType = Object.fromEntries(
    Object.entries(BYTES_BY_TYPE).map(([metric, types]) => [
      metric,
      sum(real.filter((r) => (types as ReadonlyArray<string>).includes(r.type))),
    ]),
  ) as Record<keyof typeof BYTES_BY_TYPE, number>
  return {
    requests: real.length,
    crossOriginRequests: real.filter((r) => URL.parse(r.url)?.origin !== origin).length,
    failedRequests: real.filter((r) => r.failed || r.status >= 400).length,
    transferBytes: sum(real),
    ...byType,
  }
}

/** Vue logs this in production builds too when the client DOM differs from the SSR HTML. */
export const isHydrationMismatch = (message: string): boolean => /hydration\b.*\bmismatch/i.test(message)

// --- In-page code ---------------------------------------------------------------------

interface LayoutShiftEntry extends PerformanceEntry {
  readonly value: number
  readonly hadRecentInput: boolean
}

/** Init script: starts the observers before any page script runs. */
export function installObservers(): void {
  const state = { lcp: null as number | null, shifts: [] as Array<Shift>, longTasks: [] as Array<LongTask> }
  // A registered symbol: shared with `readVitals` (same page realm), invisible to page code
  // that enumerates window properties.
  Object.defineProperty(window, Symbol.for("perf-lab.observations"), { value: state })
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- serialized into the page: must stay inside
  const observe = (type: string, onEntry: (entry: PerformanceEntry) => void) => {
    try {
      new PerformanceObserver((list) => list.getEntries().forEach(onEntry)).observe({ type, buffered: true })
    } catch {
      // Entry type not supported: the metric stays empty.
    }
  }
  observe("largest-contentful-paint", (entry) => {
    state.lcp = entry.startTime
  })
  observe("layout-shift", (entry) => {
    const shift = entry as LayoutShiftEntry
    if (!shift.hadRecentInput) state.shifts.push({ time: shift.startTime, value: shift.value })
  })
  observe("longtask", (entry) => {
    state.longTasks.push({ start: entry.startTime, duration: entry.duration })
  })
}

/** Reads the navigation timings and what the observers collected. */
export function readVitals(): PageVitals {
  const observed = (window as unknown as Record<symbol, PageObservations | undefined>)[
    Symbol.for("perf-lab.observations")
  ]
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined
  const fcp = performance.getEntriesByName("first-contentful-paint")[0]
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- serialized into the page: must stay inside
  const positive = (value: number | undefined) => (value === undefined || value <= 0 ? null : value)
  return {
    ttfb: positive(nav?.responseStart),
    fcp: positive(fcp?.startTime),
    domContentLoaded: positive(nav?.domContentLoadedEventEnd),
    load: positive(nav?.loadEventEnd),
    lcp: observed?.lcp ?? null,
    shifts: observed?.shifts ?? [],
    longTasks: observed?.longTasks ?? [],
    domNodes: document.getElementsByTagName("*").length,
  }
}
