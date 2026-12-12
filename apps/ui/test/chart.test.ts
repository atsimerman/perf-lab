import { describe, expect, it } from "vitest"
import { bandPath, linePath, linearScale, nearestIndex, niceTicks, timeTicks } from "../app/utils/chart.ts"

describe("chart geometry", () => {
  it("maps a domain onto a range, centering a flat domain", () => {
    const scale = linearScale([0, 100], [300, 0])
    expect(scale(0)).toBe(300)
    expect(scale(25)).toBe(225)
    expect(linearScale([5, 5], [0, 10])(5)).toBe(5)
  })

  it("picks round ticks from zero that cover the max", () => {
    expect(niceTicks(87)).toEqual([0, 25, 50, 75, 100])
    expect(niceTicks(40_000)).toEqual([0, 10_000, 20_000, 30_000, 40_000])
    expect(niceTicks(0.7)).toEqual([0, 0.2, 0.4, 0.6, 0.8])
    expect(niceTicks(0)).toEqual([0, 1])
  })

  it("spaces time ticks evenly, endpoints included", () => {
    expect(timeTicks(0, 100, 4)).toEqual([0, 25, 50, 75, 100])
    expect(timeTicks(5, 5)).toEqual([5])
  })

  it("finds the nearest sorted value, preferring the earlier one on a tie", () => {
    const values = [10, 20, 40]
    expect(nearestIndex(values, 0)).toBe(0)
    expect(nearestIndex(values, 29)).toBe(1)
    expect(nearestIndex(values, 30)).toBe(1)
    expect(nearestIndex(values, 99)).toBe(2)
    expect(nearestIndex([], 1)).toBe(-1)
  })

  it("draws lines and closed bands", () => {
    expect(linePath([])).toBeUndefined()
    expect(
      linePath([
        [0, 1],
        [2, 3],
      ]),
    ).toBe("M0.0,1.0L2.0,3.0")
    expect(
      bandPath(
        [
          [0, 1],
          [2, 1],
        ],
        [
          [0, 5],
          [2, 5],
        ],
      ),
    ).toBe("M0.0,1.0L2.0,1.0L2.0,5.0L0.0,5.0Z")
    expect(bandPath([[0, 1]], [[0, 5]])).toBeUndefined()
  })
})
