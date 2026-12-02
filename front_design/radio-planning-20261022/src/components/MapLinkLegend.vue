<template>
  <div class="map-link-legend" role="group" aria-label="规划链路图例">
    <strong class="map-link-legend-title">{{ title }}</strong>
    <span v-for="item in statuses" :key="item.label">
      <i aria-hidden="true" :style="{ backgroundColor: item.color }" />{{ item.label }}
    </span>
    <span><i class="solid" aria-hidden="true" />实线 · 主规划链路</span>
    <span><i class="dashed" aria-hidden="true" />虚线 · 备用链路</span>
  </div>
</template>

<script setup lang="ts">
import { LINK_STATUS_STYLES, UNKNOWN_LINK_STATUS } from '../config/link-status';

withDefaults(defineProps<{ title?: string }>(), { title: '链路状态' });

const statuses = [
  { label: '绿线 · 正常（优秀／良好）', color: LINK_STATUS_STYLES.GOOD.color },
  { label: '黄线 · 预警', color: LINK_STATUS_STYLES.WARNING.color },
  { label: '红线 · 故障', color: LINK_STATUS_STYLES.FAULT.color },
  { label: '灰线 · 状态未提供', color: UNKNOWN_LINK_STATUS.color },
];
</script>

<style scoped>
.map-link-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
  font-size: 11px;
}
.map-link-legend-title { width: 100%; font-weight: 600; }
.map-link-legend span { display: inline-flex; align-items: center; gap: 5px; }
.map-link-legend i { flex: 0 0 16px; height: 3px; }
.map-link-legend .solid,
.map-link-legend .dashed { height: 0; border-top: 2px solid currentColor; }
.map-link-legend .dashed { border-top-style: dashed; }
</style>
