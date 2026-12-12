<script setup lang="ts">
import type { NuxtError } from "#app"

const props = defineProps<{ error: NuxtError }>()
const handleError = () => clearError({ redirect: "/" })
</script>

<template>
  <NuxtLayout>
    <div class="card">
      <h1>{{ props.error.statusCode }} {{ props.error.statusMessage }}</h1>
      <p class="muted">{{ props.error.message }}</p>
      <button type="button" @click="handleError">Back to runs</button>
    </div>
  </NuxtLayout>
</template>
