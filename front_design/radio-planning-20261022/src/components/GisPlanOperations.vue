<template>
  <section
    class="plan-operations"
    aria-label="冻结方案业务操作"
  >
    <div
      class="tabs"
      role="tablist"
      aria-label="方案态势"
    >
      <button
        v-for="item in tabs"
        :key="item.id"
        role="tab"
        :aria-selected="tab === item.id"
        :class="{ active: tab === item.id }"
        @click="selectTab(item.id)"
        >{{ item.name }}</button
      >
    </div>
    <p
      v-if="notice"
      role="status"
      class="notice"
      >{{ uiVisibleText(notice) }}</p
    >
    <div
      v-show="tab === 'devices'"
      class="device-workbench"
    >
      <p
        v-if="!sameResource"
        class="notice"
        >历史资源版本：仅查看同版状态快照，不接受当前资源写操作。</p
      >
      <ResourceStatusPanel
        ref="statusPanel"
        :resource-revision="network.identity.resource_revision"
        :total="network.devices.length"
        :services="services.deviceStatuses"
        :enabled="canReadResources"
        :allow-import="sameResource && canImportStatus"
        :allow-follow="sameResource"
        complete-snapshot
        :background-enabled="directoryVisible && tab === 'devices' && !configurationVisible && !config.busy && !config.pending"
        :paused-reason="refreshPauseReason"
        @dirty="statusDirty = $event"
        @busy="statusBusy = $event"
      />
      <p role="status" data-testid="gis-status-cycle" :data-interval-seconds="runtime.snapshot?.values['PAR-01']" :data-parameter-revision="runtime.snapshot?.revision" :data-parameter-epoch="runtime.snapshot?.epoch">
        {{ status.refreshMode === 'latest' ? '最新状态应用周期' : '状态目录检查周期' }} {{ runtime.snapshot?.values['PAR-01'] ?? '未知' }} s · 参数 {{ uiVisibleText(runtime.snapshot?.revision ?? '未就绪') }} · {{ status.following ? '正在刷新' : refreshPauseReason ? '刷新已暂停' : '刷新已启用' }}
        <span v-if="(runtime.snapshot?.values['PAR-01'] ?? 0) > 60"> · 状态刷新间隔超过 60 秒</span>
        <span> · 周期不包含请求及地图绘制用时</span>
      </p>
      <p
        v-if="viewedObservationRef"
        class="notice"
        >观测 {{ uiVisibleText(viewedObservationRef.datasetId) }} · 声明成员
        {{
          viewedObservationRef.ref.deviceIds.join('、')
        }}；下方分页读取完整快照，未读取成员仍为未知。</p
      >
      <fieldset
        v-if="anchor"
        class="status-members"
      >
        <legend>频谱引用成员（已读取）</legend>
        <label
          v-for="id in availableStatusMembers"
          :key="id"
          ><input
            v-model="statusRefMembers"
            type="checkbox"
            :value="id"
          />{{ id }}</label
        >
        <button
          class="btn small"
          :disabled="!statusRefMembers.length"
          @click="statusRefMembers = []"
          >清空成员选择</button
        >
      </fieldset>
      <DeviceMonitoringPanel
        :frozen-network="network"
        :selected-id="selectedDevice"
        :device-status-anchor="anchor"
        :device-status-projections="projections"
        @select="selectDevice"
      />
      <div class="toolbar">
        <label
          >配置设备<select
            v-model="selectedDevice"
            class="input"
            :disabled="configurationVisible || config.busy"
            ><option value="">请选择设备</option
            ><option
              v-for="device in network.devices"
              :key="device.id"
              :value="device.id"
              >{{ device.id }} · {{ device.station_id }}</option
            ></select
          ></label
        >
        <button
          class="btn small"
          :disabled="!selectedDevice || !sameResource || !canReadResources"
          :title="sameResource ? '系统受理及历史，不代表真实设备下发' : '当前是历史资源版本'"
          @click="configurationVisible = true"
          >配置受理与历史</button
        >
      </div>
      <DeviceConfigurationDrawer
        v-if="configurationVisible"
        ref="configurationPanel"
        :visible="configurationVisible"
        view-context="gis"
        :device-id="selectedDevice"
        :resource-revision="network.identity.resource_revision"
        :services="services.deviceConfigurations"
        :editable="sameResource && canConfigure"
        :disabled-reason="canConfigure ? '' : '当前账号只有查看权限'"
        @close="configurationVisible = false"
      />
    </div>
    <LinkMonitoringPanel
      v-show="tab === 'links'"
      :frozen-network="network"
      :selected-id="selectedLinkId"
      :device-status-anchor="anchor"
      :device-status-projections="projections"
      @select="emit('selectLink', $event)"
      @select-station="emit('selectNode', $event)"
    />
    <SpectrumMonitoringPanel
      v-if="tab === 'spectrum'"
      ref="spectrum"
      :services="services.observations"
      :resource-revision="network.identity.resource_revision"
      :device-status-ref="observationStatusRef"
      :can-view="canReadResources"
      :can-import="canImportObservations"
      :session-generation="String(sessionGeneration)"
      @dirty-change="spectrumDirty = $event"
      @busy-change="spectrumBusy = $event"
      @select-dataset="cancelStatusRefRead"
      @select-status-ref="viewObservationStatus"
    />
    <section
      v-if="tab === 'interference'"
      class="interference-workbench"
    >
      <div class="analysis-controls toolbar">
        <label
          ><input
            v-model="analysisAreaVisible"
            type="checkbox"
            aria-label="显示干扰分析影响区域"
          />影响区域</label
        >
        <div class="analysis-slider">
          <span>影响区透明度 {{ Math.round(analysisAreaOpacity * 100) }}%</span>
          <AppRangeSlider v-model="analysisAreaOpacity" label="干扰分析影响区域透明度" />
        </div>
        <label
          ><input
            v-model="analysisLinksVisible"
            type="checkbox"
            aria-label="显示规划后链路"
          />规划链路</label
        >
        <div class="analysis-slider">
          <span>拓扑透明度 {{ Math.round(analysisTopologyOpacity * 100) }}%</span>
          <AppRangeSlider v-model="analysisTopologyOpacity" label="拓扑透明度" />
        </div>
      </div>
      <div class="interference-map">
        <MapCanvas
          :stations="[]"
          resource-read
          gis-surface
          :frozen-network="network"
          :frozen-coverage="affectedCoverageOverlay"
          :frozen-coverage-visible="affectedCoverageVisible"
          :interference-projection="analysis.mapProjection"
          :terrain-basemap="interferenceTerrain"
          :map-caption="interferenceTerrain ? '冻结 DEM 地形' : '未提供该分析来源的可核验地形'"
          :selected-id="analysisNode"
          :selected-link-id="analysisLink"
          :selected-interference-id="analysisSource"
          :show-coverage="analysisAreaVisible"
          :opacity="analysisAreaOpacity"
          :show-links="analysisLinksVisible"
          :topology-opacity="analysisTopologyOpacity"
          @select-frozen-node="mapSelection.node"
          @select-frozen-link="mapSelection.link"
          @select-interference="mapSelection.source"
        />
      </div>
      <div class="analysis-details">
        <p
          v-if="analysis.mapProjection"
          class="muted"
          >本次干扰分析 ·
          {{ analysis.mapProjection.phase === 'PREVIEW' ? '措施预览' : '措施前影响' }}</p
        >
        <p v-if="selectedImpact"
          >SNR {{ selectedImpact.snr_before_db }} dB / SINR {{ selectedImpact.sinr_after_db }} dB ·
          {{ uiCode(selectedImpact.level) }}</p
        >
        <section v-if="analysis.selected?.state === 'SUCCESS'" class="muted" aria-label="设备覆盖影响">
          <h4>设备覆盖影响</h4>
          <template v-if="affectedCoverageBase && analysis.selected.source">
            <label>覆盖设备<select v-model="affectedCoverageDevice">
              <option v-for="row in affectedCoverageDevices" :key="row.device_id" :value="row.device_id">
                {{ row.device_id }} · {{ row.node_id }}{{ affectedStationIds.has(row.node_id) ? ' · 受扰站点' : '' }}
              </option>
            </select></label>
            <label><input v-model="affectedCoverageVisible" type="checkbox" />显示设备覆盖</label>
            <InterferenceCoverageControls :base="affectedCoverageBase" :reference-scene="analysis.selected.source"
              @overlay="affectedCoverage = $event" />
          </template>
          <p v-else>此方案暂无已计算的基准覆盖。请先在网络规划的覆盖面板生成冻结覆盖。</p>
        </section>
        <InterferenceAnalysisPanel
          :source-editable="false"
          :task-context="taskContext"
          :selected-node-id="analysisNode"
          :selected-link-id="analysisLink"
          @select-node="analysisNode = $event"
          @select-link="analysisLink = $event"
          @select-source="analysisSource = $event"
        />
      </div>
      <InterferenceHistoryDrawer />
      <InterferenceMeasureDrawer
        @open-plan="openAdoptedPlan"
        @open-planning-job="emit('openJob', $event)"
        @open-adoption="openAdoptionDetail"
      />
      <InterferenceAdoptionDetailDrawer
        v-if="adoptionDetail"
        :visible="true"
        :task-id="adoptionDetail.taskId"
        :adoption-id="adoptionDetail.adoptionId"
        :services="services.interferenceWorkbench"
        @update:visible="!$event && (adoptionDetail = null)"
      />
    </section>
  </section>
</template>

<script setup lang="ts">
import AppRangeSlider from "./AppRangeSlider.vue";
import { uiVisibleText, uiCode } from '../services/ui-copy';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import MapCanvas from './MapCanvas.vue';
import InterferenceAnalysisPanel from './InterferenceAnalysisPanel.vue';
import InterferenceCoverageControls from './InterferenceCoverageControls.vue';
import type { FrozenCoverageOverlay } from '../types/frozen-coverage';
import InterferenceHistoryDrawer from './InterferenceHistoryDrawer.vue';
import InterferenceMeasureDrawer from './InterferenceMeasureDrawer.vue';
import InterferenceAdoptionDetailDrawer from './InterferenceAdoptionDetailDrawer.vue';
import { useInterferenceStore } from '../stores/interference';
import { useRuntimeParametersStore } from '../stores/runtime-parameters';
import { createGisStatusRefresh } from '../services/gis-status-refresh';
import type { GisDeviceStatusOverlay } from '../maps/gis-device-status-layer';
import { workbenchMapKey } from '../maps/interference-workbench-layers';
import { guardedAnalysisMapSelection } from '../services/gis-analysis-map-selection';
import type { TerrainBasemap } from '../services/terrain-basemap';
import ResourceStatusPanel from './ResourceStatusPanel.vue';
import DeviceMonitoringPanel from './DeviceMonitoringPanel.vue';
import LinkMonitoringPanel from './LinkMonitoringPanel.vue';
import SpectrumMonitoringPanel from './SpectrumMonitoringPanel.vue';
import DeviceConfigurationDrawer from './DeviceConfigurationDrawer.vue';
import { useResourceStatusStore } from '../stores/resource-status';
import { useDeviceConfigurationAcceptanceStore } from '../stores/device-configuration-acceptance';
import { useAuthStore } from '../stores/auth';
import type { GisNetwork, GisPlanOperationServices } from '../types/gis-plan';
import type { FrozenDeviceStatusProjection } from '../stores/monitoring';
import type { ObservationDeviceStatusRefInput } from '../types/observation';
import {
  readObservationStatusHeader,
  selectedObservationStatusRef,
} from '../services/gis-observation-status';
const props = defineProps<{
  network: GisNetwork;
  services: GisPlanOperationServices;
  currentResourceRevision?: string;
  sessionGeneration: number;
  selectedLinkId?: string;
  planVersion?: string;
  terrainBasemap?: TerrainBasemap | null;
  baselineCoverage?: FrozenCoverageOverlay | null;
  initialTab?: 'devices' | 'interference';
}>();
const emit = defineEmits<{
  selectLink: [id: string];
  selectNode: [id: string];
  analysisMap: [active: boolean];
  openPlan: [value: { taskId: string; planId: string }];
  openJob: [value: { taskId: string; jobId: string }];
  deviceStatus: [value: GisDeviceStatusOverlay | null];
}>();
const auth = useAuthStore(),
  status = useResourceStatusStore(),
  config = useDeviceConfigurationAcceptanceStore();
const tabs = [
  { id: 'devices', name: '设备状态' },
  { id: 'links', name: '链路态势' },
  { id: 'spectrum', name: '频谱观测' },
  { id: 'interference', name: '干扰分析' },
] as const;
const tab = ref<'devices' | 'links' | 'spectrum' | 'interference'>(props.initialTab ?? 'devices'),
  selectedDevice = ref(''),
  notice = ref('');
const analysis = useInterferenceStore(),
  analysisAttached = ref(false),
  analysisNode = ref(''),
  analysisLink = ref(''),
  analysisSource = ref('');
const affectedCoverage = ref<FrozenCoverageOverlay | null>(null);
const affectedCoverageVisible = ref(true);
const affectedCoverageDevice = ref('');
const affectedStationIds = computed(() => new Set(
  analysis.selected?.result?.affected_nodes.map(row => String(row.node_id)) ?? []));
const affectedCoverageDevices = computed(() => (props.baselineCoverage?.result.devices ?? [])
  .filter(row => row.status === 'COMPLETE')
  .sort((a, b) => Number(affectedStationIds.value.has(b.node_id)) - Number(affectedStationIds.value.has(a.node_id))));
watch([affectedCoverageDevices, analysisNode], ([devices, node]) => {
  const target = devices.find(row => row.node_id === node);
  if (target || !devices.some(row => row.device_id === affectedCoverageDevice.value)) {
    affectedCoverageDevice.value = target?.device_id ?? devices[0]?.device_id ?? '';
  }
}, { immediate: true });
const affectedCoverageBase = computed(() => {
  const base = props.baselineCoverage, run = analysis.selected;
  return base && run?.state === 'SUCCESS' && run.plan_id === base.anchor.plan_id
    && run.resource_revision === base.anchor.resource_revision && affectedCoverageDevice.value
    ? { ...base, deviceId: affectedCoverageDevice.value } : null;
});
const affectedCoverageOverlay = computed(() => analysis.mapProjection?.phase !== 'PREVIEW'
  && affectedCoverage.value?.deviceId === affectedCoverageBase.value?.deviceId ? affectedCoverage.value : null);
watch(() => analysis.selected?.run_id, () => { affectedCoverage.value = null; });
const analysisAreaVisible = ref(true),
  analysisAreaOpacity = ref(0.8),
  analysisLinksVisible = ref(true),
  analysisTopologyOpacity = ref(1);
const analysisMapIdentity = computed(() =>
  analysis.mapProjection
    ? workbenchMapKey(analysis.mapProjection)
    : props.network.identity.snapshot_id,
);
const mapSelection = computed(() =>
  guardedAnalysisMapSelection(
    analysisMapIdentity.value,
    () => analysisMapIdentity.value,
    (kind, id) => {
      if (kind === 'node') {
        analysisNode.value = id;
        analysisLink.value = '';
      } else if (kind === 'link') {
        analysisLink.value = id;
        analysisNode.value = '';
      } else analysisSource.value = id;
    },
    () => analysisLinksVisible.value && analysisTopologyOpacity.value > 0,
  ),
);
watch(analysisMapIdentity, () => {
  analysisNode.value = '';
  analysisLink.value = '';
  analysisSource.value = '';
});
const taskContext = computed(() =>
  props.planVersion && /^V[1-9][0-9]*$/.test(props.planVersion)
    ? {
        taskId: props.network.identity.task_id,
        planId: props.network.identity.plan_id,
        planVersion: props.planVersion,
      }
    : null,
);
const interferenceTerrain = computed(() =>
  !analysis.mapProjection ||
  (analysis.mapProjection.planId === props.network.identity.plan_id &&
    analysis.mapProjection.taskId === props.network.identity.task_id)
    ? props.terrainBasemap
    : null,
);
const selectedImpact = computed(
  () =>
    analysis.filteredImpact?.affected_nodes.find((row) => row.node_id === analysisNode.value) ??
    analysis.filteredImpact?.affected_links.find((row) => row.link_id === analysisLink.value),
);
watch(
  tab,
  (value) => {
    emit('analysisMap', value === 'interference');
    if (value === 'interference') {
      if (!analysisAttached.value) {
        analysis.bindServices({
          workbench: props.services.interferenceWorkbench,
          scenes: props.services.interferenceScenes,
        });
        analysisAttached.value = true;
      }
      analysis.start();
    } else if (analysisAttached.value) analysis.stop();
  },
  { immediate: true },
);
const configurationVisible = ref(false),
  spectrumDirty = ref(false),
  spectrumBusy = ref(false);
const statusPanel = ref<InstanceType<typeof ResourceStatusPanel>>(),
  configurationPanel = ref<InstanceType<typeof DeviceConfigurationDrawer>>();
const statusDirty = ref(false),
  statusBusy = ref(false);
const spectrum = ref<InstanceType<typeof SpectrumMonitoringPanel>>();
const runtime = useRuntimeParametersStore(),
  directoryVisible = ref(false);
const can = (permission: string) =>
  !auth.blocked && !!auth.identity?.permissions.some((value) => String(value) === permission);
const canReadResources = computed(() => can('resources.view') && can('situation.view'));
const canImportStatus = computed(() => can('resources.device.status.import'));
const canConfigure = computed(() => can('resources.device.edit'));
const canImportObservations = computed(() => can('situation.observation.import'));
const sameResource = computed(
  () =>
    !!props.currentResourceRevision &&
    props.currentResourceRevision === props.network.identity.resource_revision,
);
const anchor = computed(() =>
  status.mode === 'observed' &&
  status.batch?.resource_revision === props.network.identity.resource_revision
    ? {
        snapshotId: status.batch.snapshot_id,
        snapshotRevision: status.batch.snapshot_revision,
        resourceRevision: status.batch.resource_revision,
      }
    : null,
);
const projections = computed(() => {
  const result: Record<string, FrozenDeviceStatusProjection> = {};
  for (const device of props.network.devices) {
    const value = status.project(device.id, props.network.identity.resource_revision);
    if (value) result[device.id] = value;
  }
  return result;
});
const statusOverlay = computed<GisDeviceStatusOverlay | null>(() => canReadResources.value && anchor.value && status.appliedAt
  ? { taskId: props.network.identity.task_id, planId: props.network.identity.plan_id, networkSnapshotId: props.network.identity.snapshot_id,
      anchor: anchor.value, projections: projections.value, appliedAt: status.appliedAt, selectedDeviceId: selectedDevice.value }
  : null);
watch(statusOverlay, value => emit('deviceStatus', value), { immediate: true, flush: 'sync' });
watch(sameResource, value => { if (!value) status.setRefreshMode('fixed'); }, { flush: 'sync' });
const statusRefMembers = ref<string[]>([]),
  statusRefBusy = ref(false);
const viewedObservationRef = ref<{
  datasetId: string;
  ref: ObservationDeviceStatusRefInput;
} | null>(null);
const availableStatusMembers = computed(() =>
  Object.keys(projections.value)
    .filter((id) => !!projections.value[id]?.ref)
    .sort(),
);
const observationStatusRef = computed(() =>
  selectedObservationStatusRef(anchor.value, statusRefMembers.value, projections.value),
);
watch(
  () => (anchor.value ? JSON.stringify(anchor.value) : ''),
  () => {
    statusRefMembers.value = [];
    viewedObservationRef.value = null;
  },
);
let statusRefSerial = 0,
  statusRefRead: AbortController | undefined,
  selectingStatusRef = false;
function cancelStatusRefRead() {
  statusRefSerial++;
  statusRefRead?.abort();
  statusRefRead = undefined;
  statusRefBusy.value = false;
  if (selectingStatusRef) {
    selectingStatusRef = false;
    status.cancel();
  }
}
async function viewObservationStatus(input: {
  datasetId: string;
  datasetRevision: string;
  ref: ObservationDeviceStatusRefInput;
}) {
  if (!canReadResources.value || !(await requestLeave())) return;
  cancelStatusRefRead();
  const serial = statusRefSerial,
    owner = props.sessionGeneration,
    identity = props.network.identity.snapshot_id;
  const target = {
    datasetId: input.datasetId,
    ref: { ...input.ref, deviceIds: [...input.ref.deviceIds] },
  };
  const controller = new AbortController();
  statusRefRead = controller;
  statusRefBusy.value = true;
  notice.value = '';
  const current = () =>
    serial === statusRefSerial &&
    owner === props.sessionGeneration &&
    identity === props.network.identity.snapshot_id &&
    !controller.signal.aborted;
  try {
    const header = await readObservationStatusHeader(
      props.services.deviceStatuses,
      target.ref,
      props.network.identity.resource_revision,
      controller.signal,
    );
    if (!header || !current()) return;
    selectingStatusRef = true;
    await status.select(header, { complete: true });
    if (!current()) return;
    if (
      status.batch?.snapshot_id !== target.ref.snapshotId ||
      status.batch.snapshot_revision !== target.ref.snapshotRevision ||
      status.batch.resource_revision !== target.ref.resourceRevision ||
      status.error
    )
      throw new Error(status.error || '冻结状态快照尚未成功读取');
    viewedObservationRef.value = target;
    tab.value = 'devices';
  } catch (reason) {
    if (current()) notice.value = reason instanceof Error ? reason.message : '冻结状态引用读取失败';
  } finally {
    if (serial === statusRefSerial) {
      statusRefBusy.value = false;
      selectingStatusRef = false;
      statusRefRead = undefined;
    }
  }
}
function selectDevice(id: string) {
  if (configurationVisible.value || config.busy) {
    notice.value = '请先处理当前设备配置表单。';
    return;
  }
  const row = props.network.devices.find((device) => device.id === id);
  if (!row) return;
  selectedDevice.value = id;
  emit('selectNode', row.station_id);
}
async function requestLeave() {
  notice.value = '';
  if (
    status.pendingImport ||
    status.busy ||
    (configurationVisible.value && (config.pending || config.busy))
  ) {
    notice.value = '请先完成正在提交的操作，或核实原请求编号。';
    return false;
  }
  if (statusPanel.value && !(await statusPanel.value.requestLeave())) {
    notice.value = '请先处理设备状态导入输入。';
    return false;
  }
  if (configurationPanel.value && !(await configurationPanel.value.requestLeave())) {
    notice.value = '请先处理设备配置输入或原号。';
    return false;
  }
  if (spectrum.value && !(await spectrum.value.requestLeave())) {
    notice.value = '频谱导入尚未处理，当前输入已保留。';
    return false;
  }
  if (analysisAttached.value && !(await analysis.prepareLeave())) {
    notice.value = '请先处理干扰场景草稿或核实原请求。';
    return false;
  }
  return true;
}
// 默认只检查目录；显式跟随时由面板原子读取同版最新状态，不移动地图。
const refreshConsumer = 'gis.device-status-directory';
const refreshActive = () =>
  directoryVisible.value &&
  tab.value === 'devices' &&
  canReadResources.value &&
  !!runtime.snapshot &&
  !runtime.loading &&
  !runtime.error &&
  !statusDirty.value &&
  !statusBusy.value &&
  !status.pendingImport &&
  !configurationVisible.value &&
  !config.busy &&
  !config.pending &&
  !!statusPanel.value?.canRefreshDirectoryInBackground();
const refreshPauseReason = computed(() => !directoryVisible.value ? '页面不可见，刷新暂停'
  : tab.value !== 'devices' ? '设备状态页未激活，刷新暂停'
    : !canReadResources.value ? '当前查看权限不可用，刷新暂停'
      : !runtime.snapshot || runtime.loading || runtime.error ? '运行参数未就绪，刷新暂停'
        : statusDirty.value ? '存在未提交导入输入，刷新暂停'
          : status.pendingImport ? '导入原号待核实，刷新暂停'
            : statusBusy.value ? '正在读取或提交状态，周期刷新暂停'
              : configurationVisible.value || config.busy || config.pending ? '设备配置操作未结束，刷新暂停' : '');
const refreshIdentity = () =>
  runtime.snapshot
    ? JSON.stringify([
        props.sessionGeneration,
        props.network.identity.snapshot_id,
        props.network.identity.resource_revision,
        runtime.snapshot.epoch,
        runtime.snapshot.revision,
        status.refreshMode,
      ])
    : '';
const directoryRefresh = createGisStatusRefresh({
  active: refreshActive,
  identity: refreshIdentity,
  intervalSeconds: () => runtime.snapshot?.values['PAR-01'],
  read: (signal) =>
    statusPanel.value?.refreshDirectoryInBackground(signal) ?? Promise.resolve(false),
});
function syncDirectoryRefresh() {
  directoryRefresh.sync();
  const value = runtime.snapshot;
  if (refreshActive() && value) runtime.reportApplied(refreshConsumer, value.epoch, value.revision);
  else runtime.clearApplied(refreshConsumer);
}
watch(
  () => [refreshIdentity(), refreshActive(), runtime.snapshot?.values['PAR-01']],
  syncDirectoryRefresh,
  { flush: 'sync' },
);
function visibilityChanged() {
  directoryVisible.value = !document.hidden;
}
async function selectTab(next: typeof tab.value) {
  if (next === tab.value) return;
  if (!(await requestLeave())) return;
  cancelStatusRefRead();
  tab.value = next;
}
watch(
  () => props.initialTab,
  (value) => {
    if (value) void selectTab(value);
  },
);
function openAdoptedPlan(id: string) {
  const value = analysis.adoptions.find(
    (row) => row.state === 'SUCCESS' && row.result_plan_id === id,
  );
  if (value) emit('openPlan', { taskId: value.task_id, planId: id });
  else notice.value = '该采纳尚未生成可打开的真实方案。';
}
const adoptionDetail = ref<{ taskId: string; adoptionId: string } | null>(null);
function openAdoptionDetail(input: { adoptionId: string }) {
  const run = analysis.selected;
  const row = analysis.adoptions.find(value => value.adoption_id === input.adoptionId);
  if (!analysis.readable || tab.value !== 'interference' || !run || !row
    || row.task_id !== run.task_id || row.run_id !== run.run_id
    || row.measure_id !== analysis.measureId || row.source_hash !== run.source_hash) {
    adoptionDetail.value = null;
    notice.value = '该采纳与当前分析、措施或来源不一致，请重新读取。';
    return;
  }
  adoptionDetail.value = { taskId: row.task_id, adoptionId: row.adoption_id };
}
watch(
  () => [props.network.identity.snapshot_id, props.sessionGeneration, auth.generation,
    props.services.interferenceWorkbench, analysis.readable, tab.value, analysis.selected?.task_id,
    analysis.selected?.run_id, analysis.selected?.source_hash, analysis.measureId],
  () => { adoptionDetail.value = null; },
  { flush: 'sync' },
);
// 明确保留原号并关闭后允许离开；未关闭的输入与写等待仍须阻止刷新丢失。
const hasPending = () =>
  statusDirty.value ||
  statusBusy.value ||
  !!status.pendingImport ||
  configurationVisible.value ||
  spectrumDirty.value ||
  spectrumBusy.value ||
  (analysisAttached.value &&
    (analysis.dirty ||
      analysis.busy ||
      !!analysis.pendingScene ||
      !!analysis.pendingWrites.length));
const release = auth.registerLeave(requestLeave, hasPending);
function beforeUnload(event: BeforeUnloadEvent) {
  if (!auth.sceneRedirecting && hasPending()) {
    event.preventDefault();
    event.returnValue = '';
  }
}
onMounted(() => {
  window.addEventListener('beforeunload', beforeUnload);
  document.addEventListener('visibilitychange', visibilityChanged);
  visibilityChanged();
  syncDirectoryRefresh();
});
onBeforeUnmount(() => {
  directoryRefresh.dispose();
  emit('deviceStatus', null);
  runtime.clearApplied(refreshConsumer);
  document.removeEventListener('visibilitychange', visibilityChanged);
  release();
  cancelStatusRefRead();
  status.cancel();
  spectrum.value?.stop();
  if (analysisAttached.value) analysis.stop();
  window.removeEventListener('beforeunload', beforeUnload);
});
defineExpose({ requestLeave, selectDevice });
</script>

<style scoped>
.plan-operations {
  display: grid;
  gap: 12px;
  min-width: 0;
  padding-top: 16px;
  border-top: 1px solid #2a4055;
}
.device-workbench {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.status-members {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  border: 1px solid #2a4055;
  min-width: 0;
}
.status-members label {
  display: flex;
  align-items: center;
  gap: 5px;
}
.toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: end;
  gap: 10px;
}
label {
  display: grid;
  gap: 6px;
  min-width: 0;
}
select {
  max-width: 100%;
}
.notice {
  overflow-wrap: anywhere;
}
.interference-workbench {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(260px, 380px);
  gap: 16px;
  min-width: 0;
}
.interference-map {
  height: 560px;
  min-width: 0;
  overflow: hidden;
  border: 1px solid #2a4055;
  border-radius: 6px;
}
.analysis-controls {
  grid-column: 1 / -1;
}
.interference-map :deep(.map-wrap) {
  height: 100%;
  min-height: 0;
}
.analysis-details {
  min-width: 0;
  max-height: 560px;
  overflow: auto;
  scrollbar-gutter: stable;
}
@media (max-width: 850px) {
  .interference-workbench {
    grid-template-columns: minmax(0, 1fr);
  }
  .interference-map {
    height: 420px;
  }
  .analysis-details {
    max-height: none;
  }
}
.analysis-slider { min-width: 130px; }
</style>
