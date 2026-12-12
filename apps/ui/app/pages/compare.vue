<script setup lang="ts">
import { errorMessage, formatDate, formatDelta, formatPct, formatValue, shortSha } from "~/utils/format"

useHead({ title: "Compare · perf-lab" })

const route = useRoute()
const queryNumber = (value: unknown) => (typeof value === "string" && value !== "" ? Number(value) : null)

// The URL is the state: shareable, and back/forward work.
const selected = computed(() => ({
  a: queryNumber(route.query.a),
  b: queryNumber(route.query.b),
  threshold: queryNumber(route.query.threshold),
}))

const { data: runs } = await useFetch("/api/runs", { query: { limit: 200 } })

const form = reactive({
  a: selected.value.a,
  b: selected.value.b,
  threshold: selected.value.threshold,
})
watch(selected, (value) => Object.assign(form, value))

const ready = computed(() => selected.value.a !== null && selected.value.b !== null)
const apiQuery = computed(() => ({
  a: selected.value.a ?? undefined,
  b: selected.value.b ?? undefined,
  threshold: selected.value.threshold ?? undefined,
}))
const {
  data: report,
  error,
  status,
} = await useFetch("/api/compare", {
  query: apiQuery,
  immediate: ready.value,
  watch: [apiQuery],
})

const showAll = ref(false)

const submit = () =>
  navigateTo({
    query: { a: form.a ?? undefined, b: form.b ?? undefined, threshold: form.threshold ?? undefined },
  })

type Diff = NonNullable<typeof report.value>["comparison"]["urls"][number]["metrics"][number]

/** Only metrics that moved, unless "show identical" (same rule as the CLI's --all). */
const visible = (metric: Diff) =>
  showAll.value || metric.status !== "unchanged" || (metric.delta !== null && metric.delta !== 0)

const describe = (run: { id: number; label: string; commitSha: string | null; createdAt: string }) =>
  `#${run.id} ${run.label}${run.commitSha ? `@${shortSha(run.commitSha)}` : ""} · ${formatDate(run.createdAt)}`
</script>

<template>
  <div>
    <h1>Compare</h1>
    <p class="muted">Run B against baseline A. URLs are matched by path, so different hosts (staging, prod) compare.</p>

    <form class="toolbar" @submit.prevent="submit">
      <label>
        Baseline (A)
        <select v-model.number="form.a" required>
          <option :value="null" disabled>Pick a run</option>
          <option v-for="run in runs ?? []" :key="run.id" :value="run.id">{{ describe(run) }}</option>
        </select>
      </label>
      <label>
        Compared (B)
        <select v-model.number="form.b" required>
          <option :value="null" disabled>Pick a run</option>
          <option v-for="run in runs ?? []" :key="run.id" :value="run.id">{{ describe(run) }}</option>
        </select>
      </label>
      <label>
        Threshold %
        <input
          v-model.number="form.threshold"
          type="number"
          min="0"
          step="0.5"
          placeholder="budgets file"
          style="width: 120px"
        />
      </label>
      <button type="submit" class="primary">Compare</button>
      <label class="inline">
        <input v-model="showAll" type="checkbox" />
        Show identical metrics
      </label>
    </form>

    <p v-if="!ready" class="card empty">Pick two runs to compare.</p>
    <p v-else-if="error" class="card empty">{{ error.statusMessage }}: {{ errorMessage(error) }}</p>

    <div v-else-if="report" :class="{ refreshing: status === 'pending' }">
      <div class="card summary">
        <div>
          <strong>A</strong> {{ describe(report.runA) }}<br />
          <strong>B</strong> {{ describe(report.runB) }}
        </div>
        <div class="counts">
          <StatusTag status="regression" :label="`${report.comparison.regressions} regression(s)`" />
          <StatusTag status="improvement" :label="`${report.comparison.improvements} improvement(s)`" />
          <StatusTag status="violation" :label="`${report.budgetViolations.length} budget violation(s)`" />
        </div>
      </div>

      <div v-if="report.budgetViolations.length > 0" class="card">
        <h2>Budget violations (run B)</h2>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>URL</th>
                <th>Metric</th>
                <th class="num">Actual</th>
                <th>Rule</th>
                <th>Pattern</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="v in report.budgetViolations" :key="`${v.url}${v.metric}${v.rule}`">
                <td class="mono">{{ v.url }}</td>
                <td>{{ v.metric }}</td>
                <td class="num"><StatusTag status="violation" :label="formatValue(v.metric, v.actual)" /></td>
                <td>{{ v.rule }} {{ formatValue(v.metric, v.expected) }}</td>
                <td class="mono muted">{{ v.pattern }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <section v-for="page in report.comparison.urls" :key="page.key" class="card">
        <h2>
          {{ page.urlA === page.urlB ? page.urlA : page.key }}
          <span v-if="page.urlA !== page.urlB" class="muted mono">{{ page.urlA }} → {{ page.urlB }}</span>
        </h2>
        <p v-if="page.metrics.filter(visible).length === 0" class="muted">
          All {{ page.metrics.length }} metrics identical.
        </p>
        <div v-else class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th class="num">A</th>
                <th class="num">B</th>
                <th class="num">Δ</th>
                <th class="num">Δ%</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="m in page.metrics.filter(visible)" :key="m.metric" :class="m.status">
                <td>{{ m.metric }}</td>
                <td class="num">{{ formatValue(m.metric, m.a) }}</td>
                <td class="num">{{ formatValue(m.metric, m.b) }}</td>
                <td class="num">{{ m.delta === 0 ? "" : formatDelta(m.metric, m.delta) }}</td>
                <td class="num">{{ m.delta === 0 ? "" : formatPct(m.deltaPct) }}</td>
                <td><StatusTag :status="m.status" /></td>
              </tr>
            </tbody>
          </table>
          <p v-if="!showAll && page.metrics.length > page.metrics.filter(visible).length" class="muted">
            {{ page.metrics.length - page.metrics.filter(visible).length }} identical metric(s) hidden.
          </p>
        </div>
      </section>

      <div v-if="report.comparison.onlyInA.length + report.comparison.onlyInB.length > 0" class="card">
        <p v-if="report.comparison.onlyInA.length > 0">
          Only in A: <span class="mono">{{ report.comparison.onlyInA.join(", ") }}</span>
        </p>
        <p v-if="report.comparison.onlyInB.length > 0">
          Only in B: <span class="mono">{{ report.comparison.onlyInB.join(", ") }}</span>
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.summary {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 12px;
}

.counts {
  display: flex;
  gap: 16px;
  align-items: center;
}

label.inline {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
  padding-bottom: 6px;
}

tr.regression td:nth-child(3),
tr.regression td:nth-child(4),
tr.regression td:nth-child(5) {
  color: var(--critical);
}

tr.improvement td:nth-child(4),
tr.improvement td:nth-child(5) {
  color: var(--good-text);
}

.refreshing {
  opacity: 0.6;
}
</style>
