<script setup lang="ts">
import { bandPath, linePath, linearScale, nearestIndex, niceTicks, timeTicks } from "~/utils/chart"
import { formatDate, formatValue, shortSha } from "~/utils/format"

export interface ChartPoint {
  readonly runId: number
  readonly time: number
  readonly createdAt: string
  readonly commitSha: string | null
  readonly median: number
  readonly min: number
  readonly max: number
}

export interface ChartSeries {
  readonly label: string
  /** Categorical slot 1–8; follows the label (catalog order), never its rank on screen. */
  readonly slot: number
  /** Oldest first. */
  readonly points: ReadonlyArray<ChartPoint>
}

const props = defineProps<{ series: ReadonlyArray<ChartSeries>; metric: string }>()

const height = 300
const margin = { top: 12, right: 20, bottom: 28, left: 72 }

// SSR renders at the default width; the client measures the container and re-renders.
const root = ref<HTMLElement | null>(null)
const width = ref(800)
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (entry) width.value = Math.max(320, Math.floor(entry.contentRect.width))
  })
  if (root.value) observer.observe(root.value)
})
onBeforeUnmount(() => observer?.disconnect())

const allPoints = computed(() => props.series.flatMap((s) => s.points))
const times = computed(() => [...new Set(allPoints.value.map((p) => p.time))].toSorted((a, b) => a - b))

const yTicks = computed(() => niceTicks(Math.max(0, ...allPoints.value.map((p) => p.max))))
const x = computed(() => {
  const first = times.value[0] ?? 0
  const last = times.value.at(-1) ?? first
  return linearScale([first, last], [margin.left, width.value - margin.right])
})
const y = computed(() => linearScale([0, yTicks.value.at(-1) ?? 1], [height - margin.bottom, margin.top]))
const xTicks = computed(() =>
  times.value.length < 2
    ? times.value
    : timeTicks(times.value[0] ?? 0, times.value.at(-1) ?? 0, width.value < 600 ? 2 : 4),
)

const shortDate = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
})

const paths = computed(() =>
  props.series.map((s) => ({
    ...s,
    line: linePath(s.points.map((p) => [x.value(p.time), y.value(p.median)] as const)),
    band: bandPath(
      s.points.map((p) => [x.value(p.time), y.value(p.max)] as const),
      s.points.map((p) => [x.value(p.time), y.value(p.min)] as const),
    ),
    // Markers on every run while they stay legible; past that only the end dot.
    markers: s.points.length <= 40 ? s.points : s.points.slice(-1),
  })),
)

// Hover / keyboard: the crosshair snaps to the nearest measured run.
const active = ref<number | null>(null)
const activeTime = computed(() => (active.value === null ? null : (times.value[active.value] ?? null)))

const onPointer = (event: PointerEvent) => {
  const svg = (event.currentTarget as SVGElement).ownerSVGElement ?? (event.currentTarget as SVGSVGElement)
  const box = svg.getBoundingClientRect()
  const px = ((event.clientX - box.left) / box.width) * width.value
  const [first = 0, last = first] = [times.value[0], times.value.at(-1)]
  const time = first + ((px - margin.left) / Math.max(1, width.value - margin.left - margin.right)) * (last - first)
  active.value = nearestIndex(times.value, time)
}

const onKey = (event: KeyboardEvent) => {
  const count = times.value.length
  if (count === 0) return
  if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
    event.preventDefault()
    const step = event.key === "ArrowRight" ? 1 : -1
    active.value =
      active.value === null ? (step > 0 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, active.value + step))
  } else if (event.key === "Escape") active.value = null
}

/** Each series' latest value at or before the hovered run: "as of" that moment. */
const readout = computed(() => {
  const time = activeTime.value
  if (time === null) return []
  return props.series.flatMap((s) => {
    const point = s.points.findLast((p) => p.time <= time)
    return point ? [{ series: s, point, exact: point.time === time }] : []
  })
})

const tooltipLeft = computed(() => {
  if (activeTime.value === null) return 0
  const px = x.value(activeTime.value)
  return px > width.value * 0.6 ? px - 12 : px + 12
})
const tooltipAlignRight = computed(() => activeTime.value !== null && x.value(activeTime.value) > width.value * 0.6)

const summary = computed(
  () =>
    `${props.metric} over ${times.value.length} runs for ${props.series.map((s) => s.label).join(", ")}. Use the arrow keys to step through runs.`,
)
</script>

<template>
  <div ref="root" class="chart">
    <ul v-if="props.series.length >= 2" class="legend">
      <li v-for="s in props.series" :key="s.label">
        <svg width="16" height="8" aria-hidden="true">
          <line
            x1="0"
            y1="4"
            x2="16"
            y2="4"
            :stroke="`var(--series-${s.slot})`"
            stroke-width="2"
            stroke-linecap="round"
          />
        </svg>
        {{ s.label }}
      </li>
    </ul>

    <div class="plot">
      <svg :viewBox="`0 0 ${width} ${height}`" :width="width" :height="height" role="img" :aria-label="summary">
        <g class="grid">
          <line v-for="t in yTicks" :key="`g${t}`" :x1="margin.left" :x2="width - margin.right" :y1="y(t)" :y2="y(t)" />
        </g>
        <line class="baseline" :x1="margin.left" :x2="width - margin.right" :y1="y(0)" :y2="y(0)" />
        <g class="ticks">
          <text
            v-for="t in yTicks"
            :key="`y${t}`"
            :x="margin.left - 8"
            :y="y(t)"
            text-anchor="end"
            dominant-baseline="middle"
          >
            {{ formatValue(props.metric, t) }}
          </text>
          <text
            v-for="(t, i) in xTicks"
            :key="`x${t}`"
            :x="x(t)"
            :y="height - 8"
            :text-anchor="i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'"
          >
            {{ shortDate.format(t) }}
          </text>
        </g>

        <g v-for="s in paths" :key="s.label">
          <path v-if="s.band" :d="s.band" :fill="`var(--series-${s.slot})`" fill-opacity="0.1" />
          <path
            v-if="s.line"
            :d="s.line"
            fill="none"
            :stroke="`var(--series-${s.slot})`"
            stroke-width="2"
            stroke-linejoin="round"
            stroke-linecap="round"
          />
          <circle
            v-for="p in s.markers"
            :key="p.runId"
            :cx="x(p.time)"
            :cy="y(p.median)"
            r="4"
            :fill="`var(--series-${s.slot})`"
            stroke="var(--surface)"
            stroke-width="2"
          />
        </g>

        <line
          v-if="activeTime !== null"
          class="crosshair"
          :x1="x(activeTime)"
          :x2="x(activeTime)"
          :y1="margin.top"
          :y2="height - margin.bottom"
        />

        <rect
          class="hit"
          :x="margin.left - 12"
          :y="0"
          :width="width - margin.left - margin.right + 24"
          :height="height"
          tabindex="0"
          @pointermove="onPointer"
          @pointerleave="active = null"
          @keydown="onKey"
          @blur="active = null"
        />
      </svg>

      <div
        v-if="readout.length > 0 && activeTime !== null"
        class="tooltip"
        :class="{ right: tooltipAlignRight }"
        :style="{ left: `${tooltipLeft}px` }"
        role="status"
      >
        <div class="when">{{ formatDate(new Date(activeTime).toISOString()) }}</div>
        <div v-for="r in readout" :key="r.series.label" class="row" :class="{ stale: !r.exact }">
          <svg width="12" height="8" aria-hidden="true">
            <line
              x1="0"
              y1="4"
              x2="12"
              y2="4"
              :stroke="`var(--series-${r.series.slot})`"
              stroke-width="2"
              stroke-linecap="round"
            />
          </svg>
          <strong>{{ formatValue(props.metric, r.point.median) }}</strong>
          <span class="muted">
            {{ r.series.label }} · #{{ r.point.runId
            }}<template v-if="r.point.commitSha"> @{{ shortSha(r.point.commitSha) }}</template>
            <template v-if="r.point.min !== r.point.max">
              · {{ formatValue(props.metric, r.point.min) }}–{{ formatValue(props.metric, r.point.max) }}</template
            >
            <template v-if="!r.exact"> · earlier run</template>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chart {
  width: 100%;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  color: var(--ink-2);
  font-size: 12px;
}

.legend li {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.plot {
  position: relative;
}

svg {
  display: block;
  max-width: 100%;
  height: auto;
}

.grid line {
  stroke: var(--grid);
  stroke-width: 1;
}

.baseline {
  stroke: var(--axis);
  stroke-width: 1;
}

.ticks text {
  fill: var(--ink-2);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.crosshair {
  stroke: var(--ink-2);
  stroke-width: 1;
}

.hit {
  fill: transparent;
  outline: none;
}

.hit:focus-visible {
  stroke: var(--link);
  stroke-width: 1;
}

.tooltip {
  position: absolute;
  top: 8px;
  pointer-events: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12);
  padding: 8px 10px;
  font-size: 12px;
  white-space: nowrap;
  z-index: 1;
}

.tooltip.right {
  transform: translateX(-100%);
}

.when {
  color: var(--ink-2);
  margin-bottom: 4px;
}

.row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.row strong {
  font-variant-numeric: tabular-nums;
}

.row.stale {
  opacity: 0.7;
}
</style>
