<script setup lang="ts">
import type { ChartSeries } from "~/components/TrendChart.vue"
import { errorMessage, formatDate, formatValue, shortSha } from "~/utils/format"

useHead({ title: "Trends · perf-lab" })

/** Eight categorical slots; a label keeps its slot (catalog order) whatever else is shown. */
const SLOTS = 8

const route = useRoute()
const { data: catalog } = await useFetch("/api/catalog")

const text = (value: unknown) => (typeof value === "string" ? value : "")
const preferredMetric = (metrics: ReadonlyArray<string>) => metrics.find((m) => m === "html.ttfbMs") ?? metrics[0] ?? ""

// The URL is the state: shareable, and back/forward work.
const url = computed(() => text(route.query.url) || catalog.value?.urls[0] || "")
const metric = computed(() => text(route.query.metric) || preferredMetric(catalog.value?.metrics ?? []))
const hidden = computed(
  () =>
    new Set(
      text(route.query.hide)
        .split(",")
        .filter((l) => l !== ""),
    ),
)

const setQuery = (patch: Record<string, string | undefined>) => navigateTo({ query: { ...route.query, ...patch } })

const toggleLabel = (label: string) => {
  const next = new Set(hidden.value)
  if (next.has(label)) next.delete(label)
  else next.add(label)
  return setQuery({ hide: next.size > 0 ? [...next].join(",") : undefined })
}

const ready = computed(() => url.value !== "" && metric.value !== "")
const {
  data: trend,
  status,
  error,
} = await useFetch("/api/trend", {
  query: computed(() => ({ url: url.value, metric: metric.value, limit: 200 })),
  immediate: ready.value,
})

const slotOf = (label: string) => (catalog.value?.labels.indexOf(label) ?? -1) + 1

/** Labels past the eighth have no categorical slot: listed, not plotted. */
const labelsInTrend = computed(() => [...new Set((trend.value?.points ?? []).map((p) => p.label))])
const unplottable = computed(() => labelsInTrend.value.filter((l) => slotOf(l) < 1 || slotOf(l) > SLOTS))

const series = computed<ReadonlyArray<ChartSeries>>(() =>
  labelsInTrend.value
    .filter((label) => !hidden.value.has(label) && !unplottable.value.includes(label))
    .toSorted((x, y) => slotOf(x) - slotOf(y))
    .map((label) => ({
      label,
      slot: slotOf(label),
      points: (trend.value?.points ?? [])
        .filter((p) => p.label === label)
        .map((p) => ({
          runId: p.runId,
          time: new Date(p.createdAt).getTime(),
          createdAt: p.createdAt,
          commitSha: p.commitSha,
          median: p.value.median,
          min: p.value.min,
          max: p.value.max,
        })),
    })),
)

const tableRows = computed(() => (trend.value?.points ?? []).filter((p) => !hidden.value.has(p.label)).toReversed())
</script>

<template>
  <div>
    <h1>Trends</h1>
    <p class="muted">One metric of one URL across runs: the median, with the min–max range of each run shaded.</p>

    <p v-if="!catalog || catalog.urls.length === 0" class="card empty">No results yet.</p>
    <template v-else>
      <div class="toolbar">
        <label>
          URL
          <select :value="url" @change="setQuery({ url: ($event.target as HTMLSelectElement).value })">
            <option v-for="u in catalog.urls" :key="u" :value="u">{{ u }}</option>
          </select>
        </label>
        <label>
          Metric
          <select :value="metric" @change="setQuery({ metric: ($event.target as HTMLSelectElement).value })">
            <option v-for="m in catalog.metrics" :key="m" :value="m">{{ m }}</option>
          </select>
        </label>
        <fieldset v-if="labelsInTrend.length > 1" class="labels">
          <legend>Labels</legend>
          <label v-for="label in labelsInTrend" :key="label" class="inline">
            <input
              type="checkbox"
              :checked="!hidden.has(label)"
              :disabled="unplottable.includes(label)"
              @change="toggleLabel(label)"
            />
            {{ label }}
          </label>
        </fieldset>
      </div>

      <div class="card" :class="{ refreshing: status === 'pending' }">
        <p v-if="error" class="empty">{{ error.statusMessage }}: {{ errorMessage(error) }}</p>
        <p v-else-if="series.length === 0 || series.every((s) => s.points.length === 0)" class="empty">
          No runs measured {{ metric }} for this URL.
        </p>
        <template v-else>
          <h2>{{ metric }} · <span class="mono muted">{{ url }}</span></h2>
          <TrendChart :series="series" :metric="metric" />
          <p v-if="unplottable.length > 0" class="muted">
            Not plotted (only {{ SLOTS }} labels get a color): {{ unplottable.join(", ") }}. They are in the table.
          </p>
        </template>
      </div>

      <details v-if="tableRows.length > 0" class="card" open>
        <summary>Data ({{ tableRows.length }} runs, newest first)</summary>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="num">Run</th>
                <th>Label</th>
                <th>Commit</th>
                <th>Started</th>
                <th class="num">Median</th>
                <th class="num">Min</th>
                <th class="num">Max</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="p in tableRows" :key="p.runId">
                <td class="num"><NuxtLink :to="`/runs/${p.runId}`">#{{ p.runId }}</NuxtLink></td>
                <td>{{ p.label }}</td>
                <td class="mono">{{ shortSha(p.commitSha) || "-" }}</td>
                <td>{{ formatDate(p.createdAt) }}</td>
                <td class="num">{{ formatValue(metric, p.value.median) }}</td>
                <td class="num muted">{{ formatValue(metric, p.value.min) }}</td>
                <td class="num muted">{{ formatValue(metric, p.value.max) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </template>
  </div>
</template>

<style scoped>
.labels {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  border: 0;
  margin: 0;
  padding: 0;
}

.labels legend {
  color: var(--ink-2);
  font-size: 12px;
  margin-bottom: 4px;
  padding: 0;
}

label.inline {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  color: var(--ink);
  font-size: 14px;
}

.refreshing {
  opacity: 0.6;
}
</style>
