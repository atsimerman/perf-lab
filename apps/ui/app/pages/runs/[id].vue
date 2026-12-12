<script setup lang="ts">
import { errorMessage, formatDate, formatDuration, formatValue, shortSha } from "~/utils/format"

const route = useRoute("runs-id")
const { data, error } = await useFetch(`/api/runs/${route.params.id}`)
if (error.value) {
  throw createError({
    statusCode: error.value.statusCode ?? 500,
    statusMessage: error.value.statusMessage,
    message: errorMessage(error.value),
    fatal: true,
  })
}

useHead({ title: () => `Run #${route.params.id} · perf-lab` })

/** Results grouped per URL, collectors in run order. */
const pages = computed(() => {
  const groups = new Map<string, NonNullable<typeof data.value>["results"][number][]>()
  for (const result of data.value?.results ?? []) groups.set(result.url, [...(groups.get(result.url) ?? []), result])
  return [...groups].map(([url, results]) => ({
    url,
    results,
    // Every collector carries the same per-run samples (one fetch per run), so take the first.
    samples: results[0]?.samples ?? [],
  }))
})

const metricRows = (result: { readonly metrics: Readonly<Record<string, unknown>> }) =>
  Object.keys(result.metrics).toSorted((x, y) => x.localeCompare(y))

type Aggregate = { readonly median: number; readonly min: number; readonly max: number; readonly n: number }

const isNumeric = (value: unknown): value is Aggregate =>
  typeof value === "object" && value !== null && "median" in value

const range = (name: string, value: Aggregate) =>
  value.min === value.max ? "" : `${formatValue(name, value.min)}–${formatValue(name, value.max)}`

/** Strings and booleans aggregate to their most frequent value. */
const plain = (name: string, value: unknown) =>
  typeof value === "string" || typeof value === "boolean" ? formatValue(name, value) : "-"
</script>

<template>
  <div v-if="data">
    <div class="toolbar">
      <div>
        <h1>Run #{{ data.run.id }} · {{ data.run.label }}</h1>
        <p class="muted">
          {{ formatDate(data.run.createdAt) }} · {{ formatDuration(data.run.createdAt, data.run.finishedAt) }}
          <template v-if="data.run.commitSha"> · commit <code>{{ shortSha(data.run.commitSha) }}</code></template>
          · perf-lab {{ data.run.toolVersion }} · UA <code>{{ data.run.userAgent }}</code>
        </p>
      </div>
    </div>

    <details class="card">
      <summary>Run configuration (header values redacted)</summary>
      <pre>{{ JSON.stringify(data.run.config, null, 2) }}</pre>
    </details>

    <section v-for="page in pages" :key="page.url" class="card">
      <h2><a :href="page.url" rel="noreferrer noopener" target="_blank">{{ page.url }}</a></h2>
      <p class="muted">
        Cache per run:
        <template v-for="(s, i) in page.samples" :key="s.run">{{ i > 0 ? ", " : "" }}{{ s.cache || "-" }}</template>
      </p>

      <div v-for="result in page.results" :key="result.collector" class="collector">
        <h3>{{ result.collector }}</h3>
        <p v-if="result.error"><StatusTag status="error" :label="result.error" /></p>
        <div v-else class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Metric</th>
                <th class="num">Median</th>
                <th class="num">Min–max</th>
                <th class="num">Runs</th>
                <th />
              </tr>
            </thead>
            <tbody>
              <tr v-for="name in metricRows(result)" :key="name">
                <td>{{ name }}</td>
                <template v-if="isNumeric(result.metrics[name])">
                  <td class="num">{{ formatValue(name, result.metrics[name].median) }}</td>
                  <td class="num muted">{{ range(name, result.metrics[name]) }}</td>
                  <td class="num muted">{{ result.metrics[name].n }}</td>
                  <td>
                    <NuxtLink :to="{ path: '/trends', query: { url: page.url, metric: `${result.collector}.${name}` } }"
                      >trend</NuxtLink
                    >
                  </td>
                </template>
                <template v-else>
                  <td class="num">{{ plain(name, result.metrics[name]) }}</td>
                  <td />
                  <td />
                  <td />
                </template>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <details>
        <summary>Samples ({{ page.samples.length }} runs)</summary>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th class="num">Run</th>
                <th class="num">Attempts</th>
                <th>Cache</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="s in page.samples" :key="s.run">
                <td class="num">{{ s.run }}</td>
                <td class="num">{{ s.attempts }}</td>
                <td>{{ s.cache || "-" }}</td>
                <td>
                  <StatusTag
                    v-if="!s.ok"
                    status="error"
                    :label="s.error ? `${s.error._tag}: ${s.error.message}` : 'failed'"
                  />
                  <span v-else class="muted">ok</span>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </details>
    </section>
  </div>
</template>

<style scoped>
h3 {
  font-size: 13px;
  margin: 16px 0 4px;
  color: var(--ink-2);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
</style>
