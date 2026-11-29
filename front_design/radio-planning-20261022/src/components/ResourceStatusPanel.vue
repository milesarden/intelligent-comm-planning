<template>
  <section class="resource-status-panel" aria-label="设备状态快照">
    <div class="toolbar">
      <strong>设备状态快照</strong>
      <label>显示来源
        <select aria-label="状态显示来源" :value="status.mode" :disabled="!entry.available.value || status.busy" @change="status.setMode(($event.target as HTMLSelectElement).value as 'baseline' | 'observed')">
          <option value="baseline">台账基线</option><option value="observed" :disabled="!status.batch">构造状态快照</option>
        </select>
      </label>
      <button class="btn small" :disabled="!entry.available.value || status.busy" @click="refreshDirectory">读取批次</button>
      <button class="btn small" :disabled="!status.batch || status.busy" @click="clear">清除选择</button>
      <span>当前资源设备 {{ total ?? '未知' }} 台</span>
    </div>
    <fieldset v-if="allowFollow" class="toolbar" aria-label="状态刷新方式">
      <label><input type="radio" :name="modeName" value="fixed" :checked="status.refreshMode === 'fixed'" @change="status.setRefreshMode('fixed')" />固定批次</label>
      <label><input type="radio" :name="modeName" value="latest" :checked="status.refreshMode === 'latest'" :disabled="!directoryEligible" @change="status.setRefreshMode('latest')" />跟随最新</label>
    </fieldset>
    <p role="status" data-testid="gis-status-refresh" :data-mode="status.refreshMode" :data-checked-at="status.refreshMode === 'latest' ? status.checkedAt : directoryCheckedAt">
      {{ status.refreshMode === 'latest' ? '跟随最新' : '固定批次' }} · 最近检查成功 {{ (status.refreshMode === 'latest' ? status.checkedAt : directoryCheckedAt) || '尚无' }}
      <span v-if="status.following"> · 正在读取最新状态</span><span v-if="stagedDirectory"> · 有待应用的目录检查结果</span>
    </p>
    <p v-if="status.followError || directoryError" role="alert">刷新失败，保留最近有效状态：{{ status.followError || directoryError }}</p>
    <p v-if="!services" role="status">状态服务未接入。</p>
    <p v-if="pausedReason" role="status">{{ pausedReason }}</p>
    <p v-if="status.busy" role="status">正在读取或核验快照…</p>
    <p v-if="status.error || parseError" role="alert">{{ parseError || status.error }}</p>
    <p v-if="status.notice" role="status">{{ status.notice }}</p>
    <p v-if="leaveNotice" role="status">{{ leaveNotice }}</p>
    <button v-if="dirtyInput" class="btn small" :disabled="localBusy || !!status.pendingImport" @click="discardInput">放弃未提交导入输入</button>
    <details>
      <summary>已导入批次 · {{ status.snapshots?.total ?? '未知' }}</summary>
      <p v-if="status.snapshots?.total === 0">尚无同版状态快照</p>
      <ul>
        <li v-for="item in status.snapshots?.items ?? []" :key="item.snapshot_id">
          <button class="btn small" :disabled="!entry.available.value || status.busy" @click="status.select(item, { complete: completeSnapshot })">{{ item.source_label }}</button>
          <span>{{ item.snapshot_id }} · 导入 {{ item.imported_at }} · {{ item.total }} 台</span>
        </li>
      </ul>
      <div v-if="status.snapshots" class="toolbar">
        <button class="btn small" :disabled="status.busy || status.snapshots.page <= 1" @click="status.list(status.snapshots.page - 1)">上一批次页</button>
        <span>{{ status.snapshots.page }}</span>
        <button class="btn small" :disabled="status.busy || status.snapshots.page * status.snapshots.page_size >= status.snapshots.total" @click="status.list(status.snapshots.page + 1)">下一批次页</button>
      </div>
    </details>
    <section v-if="status.batch" aria-label="快照明细">
      <h3>{{ status.batch.source_label }} · 构造数据／非真实遥测</h3>
      <p data-testid="gis-status-state" :data-snapshot-id="status.batch.snapshot_id" :data-snapshot-revision="status.batch.snapshot_revision" :data-resource-revision="status.batch.resource_revision" :data-applied-at="status.appliedAt">
        状态批次 {{ status.batch.snapshot_id }} · {{ status.batch.snapshot_revision }} · 资源 {{ status.batch.resource_revision }} · 状态应用成功 {{ status.appliedAt || '尚无' }} · 已读 {{ Object.keys(status.snapshotRecords).length }}/{{ status.batch.total }} 台
      </p>
      <p>{{ status.batch.provenance_note }}</p>
      <p>采集范围 {{ status.batch.first_observed_at ?? '未知' }} 至 {{ status.batch.last_observed_at ?? '未知' }}；导入 {{ status.batch.imported_at }}</p>
      <p>正常 {{ status.batch.counts.NORMAL }} · 故障 {{ status.batch.counts.FAULT }} · 离线 {{ status.batch.counts.OFFLINE }} · 未知 {{ status.batch.counts.UNKNOWN }}</p>
      <label>快照状态
        <select aria-label="快照状态筛选" :value="status.filter" :disabled="status.busy || !entry.available.value" @change="status.setFilter(($event.target as HTMLSelectElement).value as StatusFilter)">
          <option value="ALL">全部</option><option value="NORMAL">正常</option><option value="FAULT">故障</option><option value="OFFLINE">离线</option><option value="UNKNOWN">未知</option>
        </select>
      </label>
      <div class="table-scroll"><table>
        <thead><tr><th>设备</th><th>状态</th><th>告警</th><th>采集时间</th><th>未知原因</th></tr></thead>
        <tbody><tr v-for="item in status.batchDetails?.items ?? []" :key="item.device_id" :data-device-id="item.device_id" :data-status="item.status ?? 'UNKNOWN'" :data-snapshot-revision="status.batch.snapshot_revision">
          <td>{{ item.device_id }}</td><td>{{ item.status === null ? '未知' : names[item.status] }}</td>
          <td>{{ item.alert === null ? '未知' : item.alert ? '有' : '无' }}</td>
          <td>{{ item.observed_at ?? '未知' }}</td><td>{{ item.unknown_reasons.join('；') || '无' }}</td>
        </tr></tbody>
      </table></div>
      <p v-if="status.batchDetails?.total === 0">该筛选下无记录</p>
      <div v-if="status.batchDetails" class="toolbar">
        <button class="btn small" :disabled="status.busy || status.batchDetails.page <= 1" @click="status.loadBatch(status.batchDetails.page - 1)">上一明细页</button>
        <span>{{ status.batchDetails.page }} · 共 {{ status.batchDetails.total }} 条</span>
        <button class="btn small" :disabled="status.busy || status.batchDetails.page * status.batchDetails.page_size >= status.batchDetails.total" @click="status.loadBatch(status.batchDetails.page + 1)">下一明细页</button>
      </div>
    </section>
    <details v-if="status.importable">
      <summary>显式导入构造状态</summary>
      <p>当前台账资源版本 <code>{{ status.revision }}</code>
        <button type="button" class="btn small" :disabled="!status.revision" @click="copyRevision">复制版本</button>
      </p>
      <button type="button" class="btn small" :disabled="!templateDevice || !status.revision || localBusy" @click="downloadTemplate">下载当前台账版本的状态 JSON 示例</button>
      <p v-if="!templateDevice">读取设备列表后可下载示例。</p>
      <p v-if="fileName">已选择 {{ fileName }}</p>
      <p v-if="versionMismatch" role="status">文件版本 {{ fileRevision }} 与当前台账版本 {{ status.revision }} 不一致。保存资源、上下架设备或切换地形场景都可能造成版本差异。</p>
      <label v-if="versionMismatch"><input v-model="rebindConfirmed" type="checkbox" :disabled="localBusy || !!status.pendingImport" />按当前台账校验设备归属和型号后导入</label>
      <label>构造状态 JSON 文件<input ref="fileInput" type="file" accept=".json,application/json" :disabled="localBusy || !!status.pendingImport" @change="readFile" /></label>
      <label>原始导入请求<textarea v-model="raw" aria-label="状态导入 JSON" rows="8" :disabled="localBusy || !!status.pendingImport" /></label>
      <div class="toolbar">
        <button class="btn" :disabled="!entry.available.value || localBusy || !!status.pendingImport" @click="submit">校验并导入</button>
        <button v-if="status.requestConflict" type="button" class="btn small" :disabled="localBusy || !!status.pendingImport" @click="renewRequest">生成新请求编号</button>
        <button v-if="status.pendingImport" class="btn" :disabled="status.busy" @click="status.verifyImport">核实原导入编号</button>
        <button v-if="status.importNotFound && status.pendingImport" class="btn" :disabled="status.busy" @click="status.submitImport(status.pendingImport)">原号重试导入</button>
        <button v-if="status.importNotFound" class="btn" :disabled="localBusy" @click="status.discardImportNotFound">放弃未查到导入（仅本地）</button>
      </div>
      <p v-if="status.pendingImport">待核实编号 {{ status.pendingImport.request_id }}</p>
      <p v-if="status.receipt">持久化回执 {{ status.receipt.request_id }} · {{ status.receipt.snapshot_id }}</p>
    </details>
  </section>
</template>
<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, useId, watch } from 'vue';
import { useResourceStatusEntry } from '../stores/resource-status';
import { useAuthStore } from '../stores/auth';
import type { DeviceStatusClient } from '../services/device-status-http';
import { randomUuid } from '../services/random-uuid';
import { deviceStatusSchema, type DeviceStatusImport } from '../types/device-status-snapshot';
import { validateStatusImport } from '../services/device-status-decode';
import type { DeviceStatusHeader, DeviceStatusReceipt, StatusFilter, StatusPage } from '../types/device-status-snapshot';
const props = withDefaults(defineProps<{
  enabled?: boolean; selectedIds?: string[]; hiddenCount?: number; pausedReason?: string;
  resourceRevision: string | undefined; total: number | null; queryBusy?: boolean; services?: DeviceStatusClient; allowImport?: boolean;
  templateDevice?: { id: string; stationId: string; modelId: string } | null;
  allowFollow?: boolean; completeSnapshot?: boolean; backgroundEnabled?: boolean;
}>(), { enabled: true, hiddenCount: 0, allowImport: false, allowFollow: false, completeSnapshot: false, backgroundEnabled: true });
const emit = defineEmits<{
  'snapshot-selected': [value: { snapshot_id: string; snapshot_revision: string; resource_revision: string }];
  imported: [value: DeviceStatusReceipt]; 'clear-snapshot': [];
  dirty: [value: boolean]; busy: [value: boolean];
}>();
const entry = useResourceStatusEntry(() => props.enabled && !props.queryBusy, () => props.resourceRevision ?? '', () => props.services, () => props.allowImport);
const status = entry.status, raw = ref(''), parseError = ref('');
const fileInput = ref<HTMLInputElement | null>(null), fileName = ref(''), fileBusy = ref(false), leaveNotice = ref('');
const acceptedInput = ref({ raw: '', fileName: '' });
const rebindConfirmed = ref(false);
const fileRevision = computed(() => {
  try { const value: unknown = JSON.parse(raw.value.replace(/^\uFEFF/, '')); validateStatusImport(value); return value.base_revision; }
  catch { return ''; }
});
const versionMismatch = computed(() => !!fileRevision.value && !!status.revision && fileRevision.value !== status.revision);
watch([raw, () => status.revision], () => { rebindConfirmed.value = false; });
let submittedInput: { requestId: string; raw: string; fileName: string } | null = null;
const dirtyInput = computed(() => raw.value !== acceptedInput.value.raw || fileName.value !== acceptedInput.value.fileName);
const localBusy = computed(() => status.busy || fileBusy.value);
let fileSerial = 0;
type Directory = StatusPage<DeviceStatusHeader>;
const auth = useAuthStore();
const modeName = useId(), directoryCheckedAt = ref(''), directoryError = ref('');
const stagedDirectory = shallowRef<{ value: Directory; previous: Directory | null; client: DeviceStatusClient; revision: string; generation: number } | null>(null);
let directorySerial = 0, directoryControl: AbortController | null = null, disposed = false;
const directoryEligible = computed(() => entry.available.value && !auth.blocked && !auth.transition && !auth.busy
  && props.backgroundEnabled && status.revision === props.resourceRevision && !dirtyInput.value && !localBusy.value && !status.pendingImport);
function discardDirectoryRefresh() {
  directorySerial++; directoryControl?.abort(); directoryControl = null; stagedDirectory.value = null;
}
watch([directoryEligible, () => props.services, () => props.resourceRevision, () => status.revision,
  () => status.snapshots, () => status.snapshots?.page, () => status.snapshots?.page_size,
  () => auth.generation, () => auth.identity?.id, () => auth.identity?.sessionId, () => status.refreshMode], discardDirectoryRefresh, { flush: 'sync' });
watch(() => props.allowFollow, allowed => { if (!allowed) status.setRefreshMode('fixed'); }, { immediate: true, flush: 'sync' });
watch([() => props.resourceRevision, () => props.services, () => auth.generation], () => { directoryCheckedAt.value = ''; directoryError.value = ''; }, { flush: 'sync' });
function canRefreshDirectoryInBackground(): boolean {
  return !disposed && directoryEligible.value && !directoryControl;
}
async function refreshDirectoryInBackground(signal?: AbortSignal): Promise<boolean> {
  const client = props.services;
  if (signal?.aborted || !canRefreshDirectoryInBackground() || !client) return false;
  const previous = status.snapshots, revision = status.revision, generation = auth.generation;
  const expected = { context: 'ledger' as const, resource_revision: revision, page: previous?.page ?? 1, page_size: previous?.page_size ?? 20 };
  const token = ++directorySerial, control = new AbortController(); directoryControl = control;
  const abort = () => { if (token === directorySerial) discardDirectoryRefresh(); else control.abort(); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    if (props.allowFollow && status.refreshMode === 'latest') {
      return await status.followLatest(control.signal, () => !disposed && token === directorySerial && directoryEligible.value && props.allowFollow);
    }
    const value = await client.listSnapshots(expected, { signal: control.signal });
    if (disposed || signal?.aborted || control.signal.aborted || token !== directorySerial || !directoryEligible.value || generation !== auth.generation
      || props.services !== client || status.revision !== revision || status.snapshots !== previous
      || value.page !== expected.page || value.page_size !== expected.page_size || value.items.some(item => item.resource_revision !== revision)) return false;
    // 后台只暂存目录，用户明确刷新后才改变可见顺序，不触碰已选快照。
    stagedDirectory.value = { value, previous, client, revision, generation };
    directoryCheckedAt.value = new Date().toISOString(); directoryError.value = '';
    return true;
  } catch (reason) {
    if (!disposed && token === directorySerial && !control.signal.aborted && directoryEligible.value && generation === auth.generation)
      directoryError.value = reason instanceof Error ? reason.message : '目录读取失败';
    return false;
  }
  finally { signal?.removeEventListener('abort', abort); if (token === directorySerial) directoryControl = null; }
}
async function refreshDirectory() {
  if (!entry.available.value || status.busy) return;
  const staged = stagedDirectory.value;
  const applicable = staged && directoryEligible.value && staged.client === props.services && staged.revision === status.revision
    && staged.previous === status.snapshots && staged.generation === auth.generation;
  discardDirectoryRefresh();
  if (staged && applicable) status.snapshots = staged.value;
  else await entry.retry();
}
const names = { NORMAL: '正常', FAULT: '故障', OFFLINE: '离线' };
watch(() => status.batch, value => { if (value) emit('snapshot-selected', { snapshot_id: value.snapshot_id, snapshot_revision: value.snapshot_revision, resource_revision: value.resource_revision }); });
watch(() => status.receipt, value => {
  if (value) {
    if (submittedInput?.requestId === value.request_id) acceptedInput.value = { raw: submittedInput.raw, fileName: submittedInput.fileName };
    emit('imported', value);
  }
});
watch(() => dirtyInput.value || !!status.pendingImport, value => emit('dirty', value), { immediate: true });
watch(localBusy, value => emit('busy', value), { immediate: true });
function clear() { status.clearSnapshot(); emit('clear-snapshot'); }
async function readFile(event: Event) {
  if (status.busy || status.pendingImport) return;
  const file = (event.target as HTMLInputElement).files?.[0]; if (!file) return;
  // 换文件即废弃旧原文；新文件失败时不能提交上一份内容。
  raw.value = ''; fileName.value = `${file.name}（${(file.size / 1024).toFixed(1)} KB）`; parseError.value = ''; submittedInput = null;
  const serial = ++fileSerial; fileBusy.value = false;
  if (file.size > 2 * 1024 * 1024) { parseError.value = '导入文件不能超过 2 MiB'; return; }
  fileBusy.value = true;
  try { const content = await file.text(); if (serial === fileSerial) { raw.value = content; parseError.value = ''; } }
  catch { if (serial === fileSerial) parseError.value = '文件读取失败'; }
  finally { if (serial === fileSerial) fileBusy.value = false; }
}
async function copyRevision() {
  try { await navigator.clipboard.writeText(status.revision); }
  catch { parseError.value = '复制失败，可选中上方资源版本号后手动复制。'; }
}
function downloadTemplate() {
  const device = props.templateDevice;
  if (!device || !status.revision) return;
  const example: DeviceStatusImport = {
    schema_version: deviceStatusSchema, context: 'ledger', request_id: randomUuid(),
    base_revision: status.revision, data_origin: 'SYNTHETIC_INTEGRATION',
    source_label: '当前台账设备状态示例', provenance_note: '仅为接口联调示例，状态未采集。',
    records: [{ device_id: device.id, node_id: device.stationId, model_id: device.modelId,
      observed_at: null, status: null, alert: null, unknown_reasons: ['示例未提供实际观测'] }],
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(example, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `设备状态示例-${status.revision}.json`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function renewRequest() {
  try {
    const value: unknown = JSON.parse(raw.value.replace(/^\uFEFF/, '')); validateStatusImport(value);
    raw.value = JSON.stringify({ ...value, request_id: randomUuid() }, null, 2);
  } catch { parseError.value = '请先修正状态 JSON。'; }
}
async function submit() {
  if (!entry.available.value || localBusy.value) return;
  try {
    const value: unknown = JSON.parse(raw.value.replace(/^\uFEFF/, '')); validateStatusImport(value); parseError.value = '';
    if (value.base_revision !== status.revision && !rebindConfirmed.value) {
      parseError.value = '请先确认按当前台账校验后导入，或使用当前版本的设备状态文件。';
      return;
    }
    const note = `原文件资源版本 ${value.base_revision}，由操作员确认按当前台账重新校验。`;
    const request = value.base_revision === status.revision ? value : {
      ...value, base_revision: status.revision, request_id: randomUuid(),
      provenance_note: `${note} ${value.provenance_note}`.slice(0, 1000),
    };
    submittedInput = { requestId: request.request_id, raw: raw.value, fileName: fileName.value };
    await status.submitImport(request);
  }
  catch (e) { parseError.value = e instanceof Error ? e.message : '导入 JSON 无效'; }
}
function discardInput() {
  if (localBusy.value || status.pendingImport) return false;
  raw.value = ''; fileName.value = ''; parseError.value = ''; acceptedInput.value = { raw: '', fileName: '' }; leaveNotice.value = '';
  submittedInput = null;
  if (fileInput.value) fileInput.value.value = '';
  return true;
}
function hasUnfinishedImport() {
  return fileBusy.value || !!status.pendingImport;
}
async function requestLeave(): Promise<boolean> {
  discardDirectoryRefresh();
  if (hasUnfinishedImport() || dirtyInput.value) {
    leaveNotice.value = '尚有文件读取、待核实原号或未提交导入输入，请先核实或明确放弃本地输入。'; return false;
  }
  // 没有导入输入或原号时，busy 只属于可取消的读取，不阻止打开其他详情。
  if (status.busy) status.cancel();
  leaveNotice.value = '';
  return true;
}
defineExpose({ requestLeave, hasUnfinishedImport, canRefreshDirectoryInBackground, refreshDirectoryInBackground });
onScopeDispose(() => { disposed = true; fileSerial++; discardDirectoryRefresh(); });
</script>
<style scoped>
.resource-status-panel { padding: 12px 0; font-size: var(--font-control); border-top: 1px solid var(--line, #d5d9de); }
.toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin: 8px 0; }
label { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin: 8px 0; }
fieldset { border: 0; padding: 0; min-width: 0; }
textarea { width: 100%; min-width: 0; resize: vertical; }
summary { cursor: pointer; margin: 10px 0; }
h3 { font-size: 14px; }
ul { list-style: none; padding: 0; max-height: 240px; overflow: auto; }
li { display: flex; gap: 8px; flex-wrap: wrap; margin: 8px 0; }
p, td, li { overflow-wrap: anywhere; }
.table-scroll { overflow: auto; }
table { width: 100%; min-width: 580px; border-collapse: collapse; }
th, td { padding: 8px; text-align: left; border-bottom: 1px solid var(--line, #d5d9de); }
[role='alert'] { color: var(--danger, #c52442); }
</style>
