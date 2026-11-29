<template>
  <AppDrawer :visible="visible" title="显式导入观测" width="620px" @update:visible="!$event && close()">
    <p class="origin">选择观测数据集，点击「预检」，通过后再点击「确认导入」。采集源配置请在「频谱接口配置」中导入。</p>
    <p class="origin">当前资源版本 {{ resourceRevision || '尚未读取' }}</p>
    <fieldset :disabled="locked || !canImport">
      <label>观测 JSON<input type="file" accept=".json,application/json" @change="upload" /></label>
      <details><summary>观测示例预设</summary>
        <div class="fields">
          <label>预设<select v-model="presetId"><option v-for="row in spectrumObservationPresets" :key="row.id" :value="row.id">{{ row.label }}</option></select></label>
          <label>观测集编号<input v-model="datasetId" maxlength="120" /></label>
          <label>资源来源版本<input v-model="resourceInput" maxlength="120" /></label>
          <label>导入来源说明<textarea v-model="note" maxlength="500" /></label>
          <label class="status-toggle"><input v-model="linkStatus" type="checkbox" :disabled="!deviceStatusRef" />关联已选冻结状态快照</label>
          <small v-if="deviceStatusRef">{{ deviceStatusRef.snapshotId }} · {{ deviceStatusRef.deviceIds.length }} 个声明成员</small>
          <button class="btn" type="button" @click="choosePreset">使用此构造示例</button>
          <button class="btn" type="button" :disabled="!resourceRevision" @click="downloadExample">下载当前资源版本的观测 JSON 示例</button>
        </div>
      </details>
    </fieldset>
    <p v-if="chosenObservation" role="status">已选择 {{ chosenObservation }}</p>
    <p v-if="store.state.file && fileSource === 'uploaded' && !store.state.preview && !store.state.error" role="status">已读取文件，请点击「预检」。</p>
    <p v-if="store.state.file && store.state.file.dataset.resourceRevision !== resourceRevision" role="alert">
      文件资源版本 {{ store.state.file.dataset.resourceRevision }} 与当前版本 {{ resourceRevision }} 不一致。
      可使用当前版本的观测示例；若文件关联冻结设备状态，请选用同资源版本的状态快照。
    </p>
    <p v-if="uploading" role="status">读取文件中</p>
    <p v-if="store.state.error" class="error" role="alert">{{ store.state.error }}</p>
    <p v-if="store.state.notice" role="status">{{ store.state.notice }}</p>
    <dl v-if="store.state.file" class="summary">
      <dt>观测集</dt><dd>{{ store.state.file.dataset.datasetId }}</dd>
      <dt>来源</dt><dd>{{ store.state.file.dataset.source.name }} · {{ store.state.file.dataset.source.configRevision }}</dd>
      <dt>资源历史来源</dt><dd>{{ store.state.file.dataset.resourceRevision }}</dd>
      <dt>帧数</dt><dd>{{ store.state.file.dataset.frames.length }}</dd>
      <dt>标源说明</dt><dd>{{ store.state.file.dataset.provenanceNote }}</dd>
      <template v-if="store.state.file.schemaVersion === 2"><dt>冻结状态来源</dt><dd>{{ store.state.file.deviceStatusRef.snapshotId }} · {{ store.state.file.deviceStatusRef.deviceIds.length }} 个声明成员 · 构造资料</dd></template>
    </dl>
    <div v-if="store.state.preview && !store.state.receipt" class="preview">
      <strong>预检通过 · 尚未写入</strong>
      <p>{{ store.state.preview.sourceBinding === 'REGISTERED_VERSION' ? '登记版本身份匹配' : '仅导入来源声明' }}</p>
      <p v-for="warning in store.state.preview.warnings" :key="warning">{{ warning }}</p>
      <small>{{ store.state.preview.previewHash }}</small>
    </div>
    <div v-if="store.state.pending" class="pending">
      <p>请求号：{{ store.state.pending.requestId }}</p>
      <button class="btn" :disabled="store.state.busy" @click="store.verify()">核实回执</button>
      <button class="btn" :disabled="store.state.busy || !canImport" @click="store.retry()">原号重试</button>
    </div>
    <dl v-if="store.state.receipt" class="summary"><dt>持久化回执</dt><dd>{{ store.state.receipt.requestId }}</dd><dt>观测版本</dt><dd>{{ store.state.receipt.datasetRevision }}</dd><dt>导入时间</dt><dd>{{ store.state.receipt.importedAt }}</dd></dl>
    <template #footer><div class="actions">
      <button class="btn" :disabled="store.state.busy || !!store.state.pending" @click="close()">{{ store.state.receipt ? '关闭' : '取消' }}</button>
      <button class="btn" :disabled="!canImport || locked || !store.state.file || !!store.state.receipt" @click="store.preview()">预检</button>
      <button class="btn primary" :disabled="!canImport || locked || !store.state.preview || !!store.state.receipt" @click="store.submit()">确认导入</button>
    </div></template>
    <DecisionDialog :request="decision" @answer="answer" />
  </AppDrawer>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import AppDrawer from './AppDrawer.vue';
import DecisionDialog from './DecisionDialog.vue';
import { spectrumObservationPresets } from '../mocks/spectrum-observation-presets';
import { createObservationImportStore } from '../stores/spectrum-observations';
import type { ObservationServices, ObservationSource, ObservationImportReceipt, ObservationDeviceStatusRefInput } from '../types/observation';
import type { Decision, DecisionRequest } from '../types/resource-edit';
const props = defineProps<{ visible: boolean; services: ObservationServices; resourceRevision: string; sourceSelection: ObservationSource | null; canImport: boolean; sessionGeneration: string; deviceStatusRef?: ObservationDeviceStatusRefInput | null }>();
const emit = defineEmits<{ 'update:visible': [value: boolean]; 'dirty-change': [value: boolean]; 'busy-change': [value: boolean]; committed: [value: ObservationImportReceipt] }>();
const store = createObservationImportStore(props.services, () => props.canImport, value => emit('committed', value));
const presetId = ref(spectrumObservationPresets[0].id), datasetId = ref(''), resourceInput = ref(props.resourceRevision), note = ref('内置频谱观测示例（构造数据，非实测）');
const uploading = ref(false), chosenObservation = ref('');
const locked = computed(() => uploading.value || store.state.busy || !!store.state.pending), decision = ref<DecisionRequest | null>(null);
const linkStatus = ref(false), fileSource = ref<'uploaded' | 'preset' | null>(null);
let resolve: ((value: Decision) => void) | undefined, uploadSerial = 0;
function answer(value: Decision) { decision.value = null; resolve?.(value); resolve = undefined; }
async function upload(event: Event) {
  if (!props.canImport || store.state.busy || store.state.pending) return;
  const input = event.target as HTMLInputElement, file = input.files?.[0], serial = ++uploadSerial;
  if (!store.beginFileSelection()) return;
  fileSource.value = 'uploaded'; uploading.value = false; input.value = '';
  if (!file) return;
  chosenObservation.value = `${file.name}（${(file.size / 1024).toFixed(1)} KB）`;
  uploading.value = true;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('文件超过2MiB，未读取或截断');
    const text = await file.text(); if (serial !== uploadSerial || !props.visible) return;
    const value = JSON.parse(text.replace(/^\uFEFF/, ''));
    if (value?.fileKind === 'SPECTRUM_SOURCE_CONFIG') throw new Error('这是采集源配置文件，请到「频谱接口配置」选择「配置 JSON」。');
    store.choose(value);
  }
  catch (reason) { if (serial === uploadSerial) store.state.error = reason instanceof SyntaxError ? '文件不是有效的 JSON，请检查文件内容。' : reason instanceof Error ? reason.message : 'JSON 文件编码或结构无效'; }
  finally { if (serial === uploadSerial) uploading.value = false; }
}
function choosePreset() {
  if (store.state.busy || store.state.pending) return;
  uploadSerial++; uploading.value = false;
  fileSource.value = 'preset'; chosenObservation.value = '';
  if (linkStatus.value && !props.deviceStatusRef) { store.choose(null); store.state.error = '未选择完整冻结状态引用'; return; }
  const preset = spectrumObservationPresets.find(row => row.id === presetId.value)!;
  const selection = props.sourceSelection;
  const source = selection && selection.minKhz === preset.minKhz && selection.maxKhz === preset.maxKhz ? { ...selection } :
    { sourceId: preset.id, name: preset.label, configRevision: 'existing-preset-v1', minKhz: preset.minKhz, maxKhz: preset.maxKhz, intervalSeconds: null };
  store.choose(presetFile(datasetId.value, resourceInput.value, source, linkStatus.value));
}
function presetFile(id: string, revision: string, source: ObservationSource, status: boolean) {
  const preset = spectrumObservationPresets.find(row => row.id === presetId.value)!;
  return { schemaVersion: status ? 2 : 1, fileKind: 'SPECTRUM_OBSERVATION_DATASET', dataOrigin: 'SYNTHETIC_INTEGRATION',
    ...(status ? { deviceStatusRef: JSON.parse(JSON.stringify(props.deviceStatusRef)) } : {}),
    dataset: { datasetId: id, provenanceNote: note.value, resourceRevision: revision, deviceStatusSnapshotId: null, source,
      frames: preset.frames.map((frame, index) => ({ frameId: frame.id, index, observedAt: frame.observedAt, label: frame.label,
        occupancyPercent: frame.occupancyPercent, abnormalBandCount: frame.abnormalBandCount, unknownReasons: [],
        bins: frame.bins.map(bin => ({ binId: bin.id, minKhz: bin.minKhz, maxKhz: bin.maxKhz, occupancyPercent: bin.occupancyPercent,
          powerDbm: bin.powerDbm, abnormal: bin.abnormal, reason: bin.reason, unknownReasons: [] })) })) } };
}
function downloadExample() {
  const preset = spectrumObservationPresets.find(row => row.id === presetId.value)!;
  const source = { sourceId: preset.id, name: preset.label, configRevision: 'existing-preset-v1', minKhz: preset.minKhz, maxKhz: preset.maxKhz, intervalSeconds: null };
  const value = presetFile(datasetId.value.trim() || `observation-${Date.now()}`, props.resourceRevision, source, false);
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${preset.id}-观测示例.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function requestLeave() {
  if (uploading.value) { uploadSerial++; uploading.value = false; }
  if (locked.value || decision.value) return false;
  if (!store.dirty) return true;
  const answer = await new Promise<Decision>(done => { resolve = done; decision.value = { title: '未提交的导入', message: '放弃当前文件和预检结果？数据库历史不受影响。', discardLabel: '放弃输入', cancelLabel: '继续导入' }; });
  return answer === 'discard';
}
async function close() { if (await requestLeave()) { clearForSession(); emit('update:visible', false); } }
function clearForSession() { uploadSerial++; uploading.value = false; answer('cancel'); store.clearForSession(); fileSource.value = null; chosenObservation.value = ''; linkStatus.value = false; }
watch(() => [props.sessionGeneration, props.canImport], () => { clearForSession(); });
watch(() => props.visible, visible => {
  if (!visible) { uploadSerial++; uploading.value = false; }
  else if (!store.state.file) resourceInput.value = props.resourceRevision;
});
// 只重新生成显式选择的预设；上传原文永不被宿主R/Ref覆盖。
watch(() => [linkStatus.value, JSON.stringify(props.deviceStatusRef), resourceInput.value, datasetId.value, note.value, presetId.value], () => {
  if (fileSource.value === 'preset' && !store.state.pending) { store.invalidatePreview(); choosePreset(); }
});
watch(() => store.dirty, value => emit('dirty-change', value), { immediate: true });
watch(locked, value => emit('busy-change', value), { immediate: true });
onBeforeUnmount(clearForSession);
defineExpose({ requestLeave, clearForSession });
</script>
<style scoped>
.origin{color:var(--muted);font-size:var(--font-control);line-height:1.7}fieldset{border:0;padding:0;min-width:0}label,.fields{display:grid;gap:8px}.fields{padding:12px 0}.summary{display:grid;grid-template-columns:110px minmax(0,1fr);gap:8px;font-size:var(--font-control)}.summary dd{margin:0;overflow-wrap:anywhere}.preview,.pending{border-left:3px solid #65b7a0;padding:12px;font-size:var(--font-control);overflow-wrap:anywhere}.pending{border-color:#cfb568}.actions{display:flex;flex-wrap:wrap;gap:8px}.error{color:#eeb0aa}details{margin:16px 0}small{overflow-wrap:anywhere}@media(max-width:500px){.summary{grid-template-columns:1fr;gap:4px}.summary dd{margin-bottom:8px}}
.status-toggle{display:flex;align-items:center;gap:8px}
</style>
