<template>
  <section v-if="base" class="interference-coverage-controls" aria-label="干扰环境叠加">
    <p v-if="referenceScene">当前分析场景 {{ referenceScene.name }} · V{{ referenceScene.versionNo }}</p>
    <label v-else>干扰环境叠加
      <select v-model="source" :disabled="busy">
        <option value="NONE">不叠加场景（使用冻结覆盖的默认结果）</option>
        <!-- 方案冻结干扰源已默认计入冻结覆盖；此处只做已保存干扰场景的单独分析。 -->
        <option value="SCENE">已保存干扰场景</option>
      </select>
    </label>
    <template v-if="source === 'SCENE' && !referenceScene">
      <label>干扰场景
        <select v-model="sceneId" :disabled="busy">
          <option value="">请选择场景</option>
          <option v-for="row in scenes" :key="row.sceneId" :value="row.sceneId">{{ row.name }}</option>
        </select>
      </label>
      <label v-if="sceneId">场景版本
        <select v-model="versionId" :disabled="busy">
          <option value="">请选择版本</option>
          <option v-for="row in versions" :key="row.versionId" :value="row.versionId">V{{ row.versionNo }} · {{ row.name }}</option>
        </select>
      </label>
    </template>
    <button v-if="source !== 'NONE' && !readOnly && !result" type="button" class="btn small"
      :disabled="busy || (source === 'SCENE' && !scene)" @click="load('POST')">按需计算受扰覆盖</button>
    <button v-if="busy && computing && !readOnly" type="button" class="btn small" @click="cancel">取消受扰覆盖计算</button>
    <p v-if="busy" role="status">{{ computing ? '正在计算设备格点的干扰与接收预算…' : '正在读取已计算的受扰覆盖…' }}</p>
    <p v-if="message" role="status">{{ message }}</p>
    <template v-if="result?.status === 'COMPLETE'">
      <label>覆盖对比视图
        <select v-model="display">
          <option value="effective">干扰后有效覆盖</option>
          <option value="difference">受扰损失对比</option>
          <option value="baseline">基准覆盖</option>
        </select>
      </label>
      <p>来源 {{ result.provenance.label }}</p>
      <div v-for="part in result.computations" :key="part.freq_khz">
        <strong>{{ part.freq_khz }} kHz</strong>
        <p>{{ area(part.before_area_km2) }} → {{ area(part.after_area_km2) }} km²</p>
        <p>保持率 {{ part.coverage_retention_pct == null ? '不适用' : area(part.coverage_retention_pct) + '%' }} ·
          压制损失 {{ area(part.suppressed_area_km2) }} km²</p>
        <p v-if="part.dominant_interference_name">主压制源 {{ part.dominant_interference_name }}</p>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { collaborationHttp } from '../services/http';
import { uiVisibleText } from '../services/ui-copy';
import type { FrozenCoverageOverlay, InterferenceCoverageResult } from '../types/frozen-coverage';
import type { InterferenceSceneSummary } from '../types/interference-scene';

const props = defineProps<{ base: FrozenCoverageOverlay | null; readOnly?: boolean; referenceScene?: InterferenceSceneSummary }>();
const emit = defineEmits<{ overlay: [value: FrozenCoverageOverlay | null] }>();
const source = ref<'NONE' | 'FROZEN_PLAN' | 'SCENE'>('NONE');
const display = ref<'effective' | 'difference' | 'baseline'>('effective');
const sceneId = ref(''), versionId = ref('');
const scenes = ref<InterferenceSceneSummary[]>([]), versions = ref<InterferenceSceneSummary[]>([]);
const scene = computed(() => props.referenceScene ?? versions.value.find(row => row.versionId === versionId.value));
const result = shallowRef<InterferenceCoverageResult | null>(null);
const busy = ref(false), computing = ref(false), message = ref('');
const area = (value: number) => Number(value.toFixed(2)).toString();
const plan = computed(() => props.base?.anchor);
const identity = computed(() => props.base && [props.base.anchor.plan_id, props.base.anchor.snapshot_id, props.base.deviceId].join('|'));
let controller: AbortController | undefined;
watch(() => [plan.value?.plan_id, props.referenceScene?.versionId], () => { source.value = props.referenceScene ? 'SCENE' : 'NONE'; sceneId.value = ''; versionId.value = ''; }, { immediate: true });
watch([source, () => plan.value?.plan_id], async ([mode], _old, onCleanup) => {
  scenes.value = [];
  if (mode !== 'SCENE' || props.referenceScene || !plan.value) return;
  const anchor = plan.value;
  let current = true;
  onCleanup(() => { current = false; });
  try {
    const page = await collaborationHttp.interferenceScenes.listScenes({ taskId: anchor.task_id, pageSize: 100 });
    if (current) scenes.value = page.items.filter(row => row.planId === anchor.plan_id);
  } catch (error) {
    if (current) message.value = uiVisibleText(error instanceof Error ? error.message : '读取干扰场景失败');
  }
});
watch([sceneId, () => plan.value?.plan_id], async ([id], _old, onCleanup) => {
  versions.value = []; versionId.value = '';
  if (!id || !plan.value) return;
  const anchor = plan.value;
  let current = true;
  onCleanup(() => { current = false; });
  try {
    const page = await collaborationHttp.interferenceScenes.listSceneVersions({ taskId: anchor.task_id, sceneId: id, pageSize: 100 });
    if (!current) return;
    versions.value = page.items.filter(row => row.planId === anchor.plan_id && row.resourceRevision === anchor.resource_revision);
    versionId.value = versions.value[0]?.versionId ?? '';
  } catch (error) {
    if (current) message.value = uiVisibleText(error instanceof Error ? error.message : '读取干扰版本失败');
  }
});

async function load(method: 'GET' | 'POST' | 'DELETE') {
  controller?.abort();
  result.value = null;
  message.value = '';
  busy.value = false;
  const base = props.base;
  if (!base || source.value === 'NONE' || (source.value === 'SCENE' && !scene.value)) return;
  const request = new AbortController();
  controller = request;
  busy.value = true;
  computing.value = method !== 'GET';
  try {
    const selectedSource = source.value;
    const selectedScene = selectedSource === 'SCENE' ? scene.value : undefined;
    let response = await collaborationHttp.interferenceCoverage(base, selectedSource, selectedScene, method, request.signal);
    while (response.state === 'RUNNING' && !request.signal.aborted && !props.readOnly) {
      computing.value = true;
      message.value = response.reason;
      await new Promise(resolve => setTimeout(resolve, 1800));
      if (!request.signal.aborted) response = await collaborationHttp.interferenceCoverage(
        base, selectedSource, selectedScene, 'GET', request.signal);
    }
    if (request.signal.aborted) return;
    result.value = response.result;
    message.value = response.result?.reasons.join('。') || response.reason;
  } catch (error) {
    if (!request.signal.aborted) message.value = uiVisibleText(error instanceof Error ? error.message : '读取受扰覆盖失败');
  } finally {
    if (controller === request) busy.value = false;
  }
}
watch([identity, source, versionId, () => props.referenceScene?.versionId], () => { void load('GET'); }, { immediate: true });
watch(() => [props.base, result.value, display.value] as const, ([base, overlay, view]) => {
  if (!base || overlay?.status !== 'COMPLETE' || overlay.provenance.device_id !== base.deviceId
      || overlay.provenance.anchor.snapshot_id !== base.anchor.snapshot_id
      || overlay.provenance.anchor.plan_id !== base.anchor.plan_id || view === 'baseline') {
    emit('overlay', null);
    return;
  }
  const byFrequency = new Map(overlay.computations.map(part => [part.freq_khz, part]));
  const device = base.result.devices.find(row => row.device_id === base.deviceId);
  if (!device) return;
  const before = device.computations.flatMap(part => part.geojson.features);
  const computations = device.computations.map(part => ({ ...part, geojson: {
    ...part.geojson, features: byFrequency.get(part.freq_khz)?.effective ?? [],
  } }));
  emit('overlay', { ...base, result: { ...base.result, devices: [{ ...device, computations }] },
    interference: { label: overlay.provenance.label, compare: view === 'difference', before,
      loss: overlay.computations.flatMap(part => part.suppressed) } });
});
function cancel() { void load('DELETE'); }
onBeforeUnmount(() => controller?.abort());
</script>

<style scoped>
.interference-coverage-controls { display: grid; gap: 0.4rem; }
p { margin: 0; }
</style>
