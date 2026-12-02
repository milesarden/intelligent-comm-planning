<template>
  <AppDrawer :visible="visible" title="显式导入观测" width="620px" @update:visible="!$event && close()">
    <p class="origin">选择观测数据集，点击「预检」，通过后再点击「确认导入」。采集源配置请在「频谱接口配置」中导入。</p>
    <p class="origin">当前资源版本 {{ resourceRevision ? '已读取' : '尚未读取' }}</p>
    <fieldset :disabled="locked || !canImport">
      <div class="file-selection">
        <input ref="fileInput" type="file" accept=".json,application/json" aria-label="观测 JSON" hidden @change="upload" />
        <button class="btn" type="button" @click="fileInput?.click()">选择观测 JSON 文件</button>
        <p v-if="chosenObservation" class="selection-label" role="status">
          {{ fileSource === 'preset' ? '已选内置示例' : '已选本地文件' }} · {{ chosenObservation }}
        </p>
        <p v-else class="origin selection-label">也可以使用下方的观测示例。</p>
      </div>
      <details><summary>观测示例预设</summary>
        <div class="fields">
          <label>预设<select v-model="presetId"><option v-for="row in spectrumObservationPresets" :key="row.id" :value="row.id">{{ row.label }}</option></select></label>
          <label>观测集编号<input v-model="datasetId" maxlength="120" placeholder="留空自动生成" /></label>
          <label>资源来源版本<input v-model="resourceInput" maxlength="120" placeholder="留空使用当前场景资源" /></label>
          <label>导入来源说明<textarea v-model="note" maxlength="500" /></label>
          <label class="status-toggle"><input v-model="linkStatus" type="checkbox" :disabled="!deviceStatusRef" />关联已选冻结状态快照</label>
          <small v-if="deviceStatusRef">{{ deviceStatusRef.deviceIds.length }} 个声明成员</small>
          <button class="btn" type="button" @click="choosePreset">使用此构造示例</button>
          <button class="btn" type="button" :disabled="!resourceRevision" @click="downloadExample">下载当前资源版本的观测 JSON 示例</button>
        </div>
      </details>
    </fieldset>
    <p v-if="store.state.file && store.state.file.dataset.resourceRevision !== resourceRevision" role="alert">
      所选文件引用的资源版本与当前场景不一致。
      可使用当前版本的观测示例；若文件关联冻结设备状态，请选用同资源版本的状态快照。
    </p>
    <dl v-if="store.state.file" class="summary">
      <dt>观测集</dt><dd>{{ uiVisibleText(store.state.file.dataset.datasetId, store.state.file.dataset.source.name) }}</dd>
      <dt>来源</dt><dd>{{ store.state.file.dataset.source.name }}</dd>
      <dt>资源来源</dt><dd>{{ store.state.file.dataset.resourceRevision === resourceRevision ? '当前场景资源' : '历史资源版本' }}</dd>
      <dt>帧数</dt><dd>{{ store.state.file.dataset.frames.length }}</dd>
      <dt>标源说明</dt><dd>{{ uiVisibleText(store.state.file.dataset.provenanceNote) }}</dd>
      <template v-if="store.state.file.schemaVersion === 2"><dt>冻结状态来源</dt><dd>{{ store.state.file.deviceStatusRef.deviceIds.length }} 个声明成员 · 构造资料</dd></template>
    </dl>
    <div v-if="store.state.preview && !store.state.receipt" class="preview">
      <strong>预检通过 · 尚未写入</strong>
      <p>{{ store.state.preview.sourceBinding === 'REGISTERED_VERSION' ? '登记版本身份匹配' : '仅导入来源声明' }}</p>
      <p v-for="warning in store.state.preview.warnings" :key="warning">{{ uiVisibleText(warning) }}</p>
    </div>
    <template #footer>
      <div class="import-footer">
        <p v-if="uploading" role="status">正在读取文件…</p>
        <p v-else-if="store.state.busy" role="status">{{ store.state.pending ? '正在处理导入请求…' : '正在预检观测数据…' }}</p>
        <p v-else-if="store.state.error" class="error" role="alert">{{ uiVisibleText(store.state.error) }}</p>
        <p v-else-if="store.state.notice" role="status">{{ uiVisibleText(store.state.notice) }}</p>
        <p v-else-if="store.state.preview" role="status">预检通过，可以确认导入。</p>
        <p v-else-if="store.state.file" role="status">数据已就绪，请点击「预检」。</p>
        <p v-if="store.state.pending && !store.state.busy" class="origin">导入结果待核实。</p>
        <div class="actions">
          <button class="btn" :disabled="store.state.busy || !!store.state.pending" @click="close()">取消</button>
          <template v-if="store.state.pending && !store.state.busy">
            <button class="btn" :disabled="!canImport" @click="store.verify()">核实回执</button>
            <button class="btn" :disabled="!canImport" @click="store.retry()">原号重试</button>
          </template>
          <template v-else>
            <button class="btn" :disabled="!canImport || locked || !store.state.file" @click="store.preview()">预检</button>
            <button class="btn primary" :disabled="!canImport || locked || !store.state.preview" @click="store.submit()">确认导入</button>
          </template>
        </div>
      </div>
    </template>
    <DecisionDialog :request="decision" @answer="answer" />
  </AppDrawer>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import AppDrawer from './AppDrawer.vue';
import { uiVisibleText } from '../services/ui-copy';
import DecisionDialog from './DecisionDialog.vue';
import { spectrumObservationPresets } from '../mocks/spectrum-observation-presets';
import { createObservationImportStore } from '../stores/spectrum-observations';
import type { ObservationServices, ObservationSource, ObservationImportReceipt, ObservationDeviceStatusRefInput } from '../types/observation';
import type { Decision, DecisionRequest } from '../types/resource-edit';
const props = defineProps<{ visible: boolean; services: ObservationServices; resourceRevision: string; sourceSelection: ObservationSource | null; canImport: boolean; sessionGeneration: string; deviceStatusRef?: ObservationDeviceStatusRefInput | null }>();
const emit = defineEmits<{ 'update:visible': [value: boolean]; 'dirty-change': [value: boolean]; 'busy-change': [value: boolean]; committed: [value: ObservationImportReceipt] }>();
const store = createObservationImportStore(props.services, () => props.canImport, finishImport);
const presetId = ref(spectrumObservationPresets[0].id), datasetId = ref(''), resourceInput = ref(''), note = ref('内置频谱观测示例（构造数据，非实测）');
const fileInput = ref<HTMLInputElement>();
const uploading = ref(false), chosenObservation = ref('');
const locked = computed(() => uploading.value || store.state.busy || !!store.state.pending), decision = ref<DecisionRequest | null>(null);
const linkStatus = ref(false), fileSource = ref<'uploaded' | 'preset' | null>(null);
let resolve: ((value: Decision) => void) | undefined, uploadSerial = 0;
function answer(value: Decision) { decision.value = null; resolve?.(value); resolve = undefined; }
async function upload(event: Event) {
  if (!props.canImport || store.state.busy || store.state.pending) return;
  const input = event.target as HTMLInputElement, file = input.files?.[0], serial = ++uploadSerial;
  if (!store.beginFileSelection()) return;
  fileSource.value = null; chosenObservation.value = ''; uploading.value = false; input.value = '';
  if (!file) return;
  fileSource.value = 'uploaded';
  chosenObservation.value = `${file.name}（${(file.size / 1024).toFixed(1)} KB）`;
  uploading.value = true;
  try {
    if (file.size > 2 * 1024 * 1024) throw new Error('文件超过2 MB，未读取或截断');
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
  const id = datasetId.value.trim() || 'observation-' + crypto.randomUUID();
  store.choose(presetFile(id, resourceInput.value.trim() || props.resourceRevision, source, linkStatus.value));
  if (store.state.file) {
    chosenObservation.value = preset.label;
  }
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
function finishImport(receipt: ObservationImportReceipt) {
  clearForSession();
  emit('update:visible', false);
  emit('committed', receipt);
}
function clearForSession() {
  uploadSerial++;
  uploading.value = false;
  answer('cancel');
  store.clearForSession();
  fileSource.value = null;
  chosenObservation.value = '';
  datasetId.value = '';
  linkStatus.value = false;
}
watch(() => [props.sessionGeneration, props.canImport], () => { clearForSession(); });
watch(() => props.visible, visible => {
  if (!visible) { uploadSerial++; uploading.value = false; }
  else if (!store.state.file) resourceInput.value = '';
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
.origin{color:var(--muted);font-size:var(--font-control);line-height:1.7}fieldset{border:0;padding:0;min-width:0}label,.fields{display:grid;gap:8px}.fields{padding:12px 0}.summary{display:grid;grid-template-columns:110px minmax(0,1fr);gap:8px;font-size:var(--font-control)}.summary dd{margin:0;overflow-wrap:anywhere}.preview{border-left:3px solid #65b7a0;padding:12px;font-size:var(--font-control);overflow-wrap:anywhere}.actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
.file-selection{display:grid;justify-items:start;gap:6px}
.selection-label,.import-footer p{margin:0;overflow-wrap:anywhere}
.import-footer{display:grid;gap:7px;width:100%;font-size:var(--font-control);line-height:1.5}
.error{color:#eeb0aa}details{margin:16px 0}small{overflow-wrap:anywhere}@media(max-width:500px){.summary{grid-template-columns:1fr;gap:4px}.summary dd{margin-bottom:8px}}
.status-toggle{display:flex;align-items:center;gap:8px}
</style>
