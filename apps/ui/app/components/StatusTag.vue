<script setup lang="ts">
/** A state never carries meaning by color alone: icon + label, color only on the icon. */
type Status = "regression" | "improvement" | "violation" | "changed" | "added" | "removed" | "unchanged" | "error"

const props = defineProps<{ status: Status; label?: string }>()

const meta: Record<Status, { readonly icon: string; readonly tone: string; readonly text: string }> = {
  regression: { icon: "▲", tone: "critical", text: "regression" },
  improvement: { icon: "▼", tone: "good", text: "improvement" },
  violation: { icon: "■", tone: "critical", text: "over budget" },
  error: { icon: "✕", tone: "critical", text: "error" },
  changed: { icon: "●", tone: "neutral", text: "changed" },
  added: { icon: "+", tone: "neutral", text: "added" },
  removed: { icon: "−", tone: "neutral", text: "removed" },
  unchanged: { icon: "", tone: "neutral", text: "" },
}
</script>

<template>
  <span v-if="meta[props.status].text" class="tag" :class="meta[props.status].tone">
    <span class="icon" aria-hidden="true">{{ meta[props.status].icon }}</span>
    {{ props.label ?? meta[props.status].text }}
  </span>
</template>

<style scoped>
.tag {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  white-space: nowrap;
  font-size: 12px;
}

.icon {
  font-size: 10px;
}

.critical .icon {
  color: var(--critical);
}

.good .icon {
  color: var(--good-text);
}

.neutral {
  color: var(--ink-2);
}
</style>
