<template>
  <section v-if="legend" class="situation-coverage-legend" aria-label="当前设备覆盖图例">
    <strong>设备 {{ legend.deviceId }} · {{ legend.display === 'field' && legend.powerRange ? '覆盖场强（dBm）' : '预测覆盖' }}</strong>
    <p>{{ overlay?.interference ? '计入干扰：' + overlay.interference.label : '无干扰基准覆盖' }}</p>
    <p v-if="overlay?.interference?.compare">虚线为基准边界 · 紫红区域为干扰压制失效区</p>
    <p v-if="!legend.cells">当前设备没有可显示的达标覆盖格面。</p>
    <template v-else-if="legend.display === 'field'">
      <template v-if="legend.powerRange">
        <p>预测接收功率 {{ legend.powerRange }} dBm</p>
        <div class="power-scale">
          <span v-for="band in legend.powerBands" :key="band.label" class="coverage-palette-item">
            <i :style="{ background: coverageColorCss(band.color) }" />{{ band.label }} {{ band.range }} dBm
          </span>
        </div>
        <p>按预测接收功率固定分级着色。透明处可能未达门限或未计算。</p>
      </template>
      <p v-else>此结果缺少逐格接收功率，无法显示 dBm 场强分级。</p>
    </template>
    <template v-else-if="legend.display === 'strength'">
      <p class="strength-scale">
        <span class="coverage-palette-item"><i :style="{ background: coverageColorCss(coverageStrength.STRONG) }" />强 ≥20 dB</span>
        <span class="coverage-palette-item"><i :style="{ background: coverageColorCss(coverageStrength.MEDIUM) }" />中 10–&lt;20 dB</span>
        <span class="coverage-palette-item"><i :style="{ background: coverageColorCss(coverageStrength.WEAK) }" />弱 0–&lt;10 dB</span>
      </p>
      <p>按接收门限以上的余量分级；不是绝对场强等级。</p>
    </template>
    <p v-else>轮廓表示已计算达标格面的边界，保留盲区及未达标区域。</p>
    <p v-if="legend.display !== 'boundary' && legend.hasDiffraction" class="terrain-legend">
      <span v-if="legend.hasSight">含视距格面</span><span>含地形遮挡后仍可达的格面</span>
    </p>
    <p v-if="!overlay?.interference">此为基准覆盖，未计入干扰源；存在同频干扰时实际覆盖可能缩小。</p>
    <p v-else>受扰结果按干扰源与设备的频率重叠、方向图和传播损耗预测，参数中的假设值待确认。</p>
    <p v-if="legend.hf">短波结果采用典型电离层参数，大气噪声未计入，地波模型待核验。</p>
    <p v-if="deviceFrequencySources">{{ deviceFrequencySources }}</p>
    <p v-if="legend.local">格面分辨率 {{ legend.resolutionM }} m · 算法预测，非实测</p>
    <p v-else>历史预测结果，非实测</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { FrozenCoverageOverlay } from '../types/frozen-coverage';
import { coverageColorCss, coverageStrength } from '../maps/frozen-coverage-palette';
import { frozenCoverageLegend } from '../services/frozen-coverage-legend';
const props = defineProps<{ overlay: FrozenCoverageOverlay | null }>();
const legend = computed(() => frozenCoverageLegend(props.overlay));
const deviceFrequencySources = computed(() => {
  const parts = props.overlay?.result.devices.find(row => row.device_id === props.overlay?.deviceId)?.computations;
  if (!parts?.length) return '';
  return parts.map(part => `${part.freq_khz} kHz · ${part.frequency_source === 'FROZEN_DEVICE' ? '冻结设备工作频点' : '规划链路频点'}`).join(' / ');
});
</script>

<style scoped>
.situation-coverage-legend { max-width: 310px; padding: 10px 12px; border: 1px solid #3b5b67; border-radius: 6px; background: #0b2032ed; color: #c7dfef; font-size: var(--font-secondary); line-height: 1.6; pointer-events: none; }
.situation-coverage-legend strong { color: #e1f0f2; }
p { margin: 4px 0 0; }
.field-scale, .strength-scale { display: flex; gap: 9px; align-items: center; }.strength-scale { flex-wrap: wrap; }
.field-scale { margin-top: 5px; }.field-scale i { flex: 1; height: 10px; border-radius: 2px; }
.power-scale{display:grid;grid-template-columns:1fr;gap:2px 8px}
.terrain-legend{display:flex;flex-wrap:wrap;gap:4px 12px}
</style>
