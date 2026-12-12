<script setup lang="ts">
import { errorMessage, formatDate, formatDuration, shortSha } from "~/utils/format"

useHead({ title: "Runs · perf-lab" })

const { data: runs, error } = await useFetch("/api/runs", { query: { limit: 100 } })

// Default selection: the latest run (B) against the one before it (A).
const a = ref<number | null>(runs.value?.[1]?.id ?? null)
const b = ref<number | null>(runs.value?.[0]?.id ?? null)
const canCompare = computed(() => a.value !== null && b.value !== null && a.value !== b.value)

const compare = () => navigateTo({ path: "/compare", query: { a: a.value, b: b.value } })
</script>

<template>
  <div>
    <div class="toolbar">
      <div>
        <h1>Runs</h1>
        <p class="muted">Pick a baseline (A) and a run to check (B), then compare.</p>
      </div>
      <span style="flex: 1" />
      <button type="button" class="primary" :disabled="!canCompare" @click="compare">Compare A → B</button>
    </div>

    <div class="card">
      <p v-if="error" class="empty">Could not load runs: {{ errorMessage(error) }}</p>
      <p v-else-if="!runs || runs.length === 0" class="empty">
        No runs yet. In the container terminal: <code>pnpm perf-lab run https://example.com/ --label test</code>
      </p>
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>A</th>
              <th>B</th>
              <th class="num">Run</th>
              <th>Label</th>
              <th>Commit</th>
              <th>Started</th>
              <th class="num">Duration</th>
              <th class="num">URLs</th>
              <th>Failures</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="run in runs" :key="run.id">
              <td>
                <input v-model="a" type="radio" name="a" :value="run.id" :aria-label="`Baseline run ${run.id}`" />
              </td>
              <td>
                <input v-model="b" type="radio" name="b" :value="run.id" :aria-label="`Compared run ${run.id}`" />
              </td>
              <td class="num"><NuxtLink :to="`/runs/${run.id}`">#{{ run.id }}</NuxtLink></td>
              <td>{{ run.label }}</td>
              <td class="mono">{{ shortSha(run.commitSha) || "-" }}</td>
              <td>{{ formatDate(run.createdAt) }}</td>
              <td class="num">{{ formatDuration(run.createdAt, run.finishedAt) }}</td>
              <td class="num">{{ run.urls }}</td>
              <td>
                <StatusTag v-if="run.failures > 0" status="error" :label="`${run.failures} failed`" />
                <span v-else class="muted">none</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>
</template>
