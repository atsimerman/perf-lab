/** Pure geometry for the SVG charts (unit-tested in test/chart.test.ts). */

export type Scale = (value: number) => number

export const linearScale =
  (domain: readonly [number, number], range: readonly [number, number]): Scale =>
  (value) => {
    const [d0, d1] = domain
    const [r0, r1] = range
    return d1 === d0 ? (r0 + r1) / 2 : r0 + ((value - d0) / (d1 - d0)) * (r1 - r0)
  }

const niceStep = (rough: number): number => {
  const magnitude = 10 ** Math.floor(Math.log10(rough))
  const residual = rough / magnitude
  const nice = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 2.5 ? 2.5 : residual <= 5 ? 5 : 10
  return nice * magnitude
}

/**
 * Round ticks from 0 to at least `max` (about `count` intervals). Value axes start at zero
 * so a small change never looks like a large one.
 */
export const niceTicks = (max: number, count = 4): ReadonlyArray<number> => {
  if (!(max > 0)) return [0, 1]
  const step = niceStep(max / count)
  const top = Math.ceil(max / step) * step
  const ticks: Array<number> = []
  for (let i = 0; i * step <= top + step / 1e9; i++) ticks.push(Number((i * step).toPrecision(12)))
  return ticks
}

/** `count` evenly spaced time ticks between the first and last timestamp (inclusive). */
export const timeTicks = (from: number, to: number, count = 4): ReadonlyArray<number> => {
  if (to <= from) return [from]
  return Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count)
}

/** Index of the value in a sorted array closest to `target` (binary search). */
export const nearestIndex = (sorted: ReadonlyArray<number>, target: number): number => {
  if (sorted.length === 0) return -1
  let lo = 0
  let hi = sorted.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((sorted[mid] ?? 0) < target) lo = mid + 1
    else hi = mid
  }
  const prev = lo - 1
  return prev >= 0 && Math.abs((sorted[prev] ?? 0) - target) <= Math.abs((sorted[lo] ?? 0) - target) ? prev : lo
}

/** SVG path through points; `undefined` when empty. */
export const linePath = (points: ReadonlyArray<readonly [number, number]>): string | undefined =>
  points.length === 0
    ? undefined
    : points.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`).join("")

/** Closed band between an upper and a lower line over the same x positions. */
export const bandPath = (
  upper: ReadonlyArray<readonly [number, number]>,
  lower: ReadonlyArray<readonly [number, number]>,
): string | undefined => {
  const top = linePath(upper)
  if (top === undefined || upper.length < 2) return undefined
  const bottom = lower
    .toReversed()
    .map(([x, y]) => `L${x.toFixed(1)},${y.toFixed(1)}`)
    .join("")
  return `${top}${bottom}Z`
}
