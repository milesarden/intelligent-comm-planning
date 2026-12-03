<template>
  <section v-if="summary" class="coverage-interference-view" aria-label="覆盖视图">
    <label>覆盖视图
      <select :value="modelValue" class="input" :disabled="!summary.usable"
        @change="emit('update:modelValue', ($event.target as HTMLSelectElement).value as CoverageInterferenceView)">
        <option v-for="(label, key) in coverageViewLabels" :key="key" :value="key">{{ label }}</option>
      </select>
    </label>
    <p v-if="summary.sources.length" class="note">已计入方案冻结干扰源：{{ sourceText }}</p>
    <template v-if="summary.usable && summary.device">
      <p v-for="part in summary.device.computations" :key="part.freq_khz" class="note">
        {{ format(part.freq_khz / 1000) }} MHz · 基准 {{ format(part.before_area_km2) }} km² → 受扰后 {{ format(part.after_area_km2) }} km²
        · 保持率 {{ part.coverage_retention_pct == null ? '不适用' : format(part.coverage_retention_pct) + '%' }}
        <template v-if="part.dominant_interference_name"> · 主压制源 {{ part.dominant_interference_name }}</template>
      </p>
    </template>
    <p v-if="summary.note" class="note" role="status">{{ uiVisibleText(summary.note) }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { uiVisibleText } from '../services/ui-copy';
import { coverageInterferenceSummary, coverageViewLabels } from '../services/coverage-interference';
import type { CoverageInterferenceView, FrozenCoverageCache } from '../types/frozen-coverage';

const props = defineProps<{ cache: FrozenCoverageCache | null | undefined; deviceId: string; modelValue: CoverageInterferenceView }>();
const emit = defineEmits<{ 'update:modelValue': [value: CoverageInterferenceView] }>();
const summary = computed(() => coverageInterferenceSummary(props.cache, props.deviceId));
const sourceText = computed(() => {
  const names = summary.value?.sources ?? [];
  return names.length > 4 ? `${names.slice(0, 4).join('、')} 等 ${names.length} 个` : names.join('、');
});
const format = (value: number) => Number(value.toFixed(2)).toString();
</script>

<style scoped>
.coverage-interference-view { display: grid; gap: 5px; }
.note { margin: 0; font-size: var(--font-secondary, 12px); line-height: 1.7; overflow-wrap: anywhere; }
</style>
