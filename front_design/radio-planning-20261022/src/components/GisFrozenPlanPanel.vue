<template>
  <section
    class="frozen-workspace"
    aria-label="数据库冻结方案"
  >
    <form
      class="toolbar catalog-tools"
      @submit.prevent="search()"
    >
      <label
        >方案搜索
        <input
          v-model="searchText"
          class="input"
          maxlength="120"
      /></label>
      <label
        >状态
        <select
          v-model="state"
          class="input"
          ><option value="">全部</option
          ><option value="SAVED">已保存</option
          ><option value="REFERENCE">参考方案</option
          ><option value="CONFIRMED">已确认</option></select
        ></label
      >
      <button
        class="btn"
        :disabled="model.listing"
        >查询</button
      >
      <span role="status">{{
        model.listing ? '读取方案目录中' : `共 ${model.catalog?.total ?? 0} 条`
      }}</span>
    </form>
    <p
      v-if="model.listError"
      role="alert"
      class="notice"
      >{{ uiVisibleText(model.listError) }}<span v-if="model.catalog"> · 当前保留上次目录，未更新</span></p
    >
    <div class="catalog-table">
      <table
        ><thead
          ><tr><th>方案 / 任务</th><th>版本与状态</th><th>保存时间</th><th>操作</th></tr></thead
        >
        <tbody
          ><tr
            v-for="row in model.catalog?.items ?? []"
            :key="row.id"
          >
            <td
              >{{ row.name }}</td
            >
            <td
              >{{ row.version }} · {{ labels[row.state]
              }}<small v-if="row.sourceChanged">来源已变化，历史保留</small></td
            >
            <td>{{ row.savedAt }}</td
            ><td
              ><button
                class="btn small"
                type="button"
                :disabled="model.opening"
            @click="openPlan(row)"
                >打开冻结网络</button
              ></td
            >
          </tr></tbody
        >
      </table>
      <p
        v-if="!model.listing && model.catalog?.total === 0"
        class="notice"
        >暂无已保存方案。请在网络规划中计算并保存方案。</p
      >
    </div>
    <div class="toolbar"
      ><button
        class="btn small"
        :disabled="page <= 1 || model.listing"
        @click="changePage(-1)"
        >上一页</button
      ><span>第 {{ page }} 页</span
      ><button
        class="btn small"
        :disabled="!model.catalog || page * 10 >= model.catalog.total || model.listing"
        @click="changePage(1)"
        >下一页</button
      ></div
    >
    <p
      v-if="model.opening"
      role="status"
      class="notice"
      >正在打开指定冻结方案…</p
    >
    <p
      v-if="model.error"
      role="alert"
      class="notice"
      >{{ uiVisibleText(model.error) }}</p
    >
    <template v-if="model.network">
      <div class="snapshot-heading toolbar"
        ><strong>方案 {{ model.planVersion || '版本未提供' }}</strong
        ><span>算法预测</span
        ><span v-if="model.network.identity.source_changed">历史来源已变化</span
        ><button
          class="btn small"
          @click="closeNetwork"
          >关闭网络</button
        ></div
      >
      <p v-if="deviceStatus && !analysisMap" class="status-render-anchor" role="status" data-testid="gis-device-status-render"
        :data-snapshot-id="deviceStatus.anchor.snapshotId" :data-snapshot-revision="deviceStatus.anchor.snapshotRevision"
        :data-resource-revision="deviceStatus.anchor.resourceRevision" :data-network-snapshot-id="deviceStatus.networkSnapshotId"
        :data-applied-at="deviceStatus.appliedAt" :data-rendered-at="statusRender?.renderedAt ?? ''" :data-point-count="statusRender?.pointCount ?? 0">
        已叠加冻结设备状态
        · {{ statusRender ? '地图绘制完成 ' + statusRender.renderedAt + ' · ' + statusRender.pointCount + ' 台' : '等待地图绘制完成' }}
      </p>
      <div v-show="!analysisMap" class="frozen-layout">
        <div class="frozen-map">
          <MapCanvas
            :stations="[]"
            resource-read
            gis-surface
            :frozen-network="model.network"
            :frozen-device-status="deviceStatus"
            :planning-overlay="coverageOverlay"
            :frozen-coverage="viewedCoverage"
            :show-coverage="showCoverage"
            :coverage-display="coverageDisplay"
            :terrain-basemap="basemap"
            :map-caption="basemap ? '冻结 DEM 地形' : groundMessage"
            :selected-id="model.selectedNodeId"
            :selected-link-id="model.selectedLinkId"
            :selected-demand-id="model.selectedDemandId"
            @select-frozen-node="model.selectNode"
            @select-frozen-link="model.selectLink"
            @select-frozen-demand="model.selectDemand"
            @device-status-rendered="acceptStatusRender"
            @select-frozen-device="operationPanel?.selectDevice($event)"
          />
        </div>
        <aside class="frozen-details">
          <div class="coverage-controls">
            <label><input v-model="showCoverage" type="checkbox" :disabled="!model.surface?.coverage && !coverageCache?.result" />覆盖结果</label>
            <template v-if="coverageCache?.result">
              <label>覆盖设备<select v-model="coverageDevice">
                <option v-for="device in coverageDevices" :key="device.device_id" :value="device.device_id">{{ device.device_id }} · {{ device.band }}</option>
              </select></label>
              <label>覆盖表达<select v-model="frozenDisplay">
                <option value="field">场强分级（dBm）</option><option value="boundary">覆盖边界</option>
              </select></label>
            </template>
            <select v-else v-model="coverageDisplay" class="input" aria-label="覆盖显示方式" :disabled="!model.surface?.coverage">
              <option value="auto">自动</option><option value="raster">历史栅格</option><option value="contour">覆盖轮廓</option>
            </select>
            <CoverageInterferenceView v-if="coverageCache?.result" v-model="coverageView" :cache="coverageCache" :device-id="coverageDevice" />
            <p v-if="coverageNotice" role="status">{{ coverageNotice }}</p>
            <span v-if="model.surface?.coverage_notice" class="muted">{{ uiVisibleText(model.surface.coverage_notice) }}</span>
          </div>
          <div class="toolbar"
            ><strong
              >{{ model.network.nodes.length }} 节点 / {{ model.network.links.length }} 链路</strong
            ></div
          >
          <label
            >链路<select
              class="input"
              :value="model.selectedLinkId"
              @change="model.selectLink(($event.target as HTMLSelectElement).value)"
              ><option value="">请选择</option
              ><option
                v-for="link in model.network.links"
                :key="link.id"
                :value="link.id"
                >{{ link.id }} · {{ link.backup ? '备用' : '主用' }}</option
              ></select
            ></label
          >
          <label
            >通联需求<select
              class="input"
              :value="model.selectedDemandId"
              @change="model.selectDemand(($event.target as HTMLSelectElement).value)"
              ><option value="">请选择</option
              ><option
                v-for="demand in model.network.demands"
                :key="demand.id"
                :value="demand.id"
                >{{ demand.id }} · {{ demand.source_id }} → {{ demand.target_id }}</option
              ></select
            ></label
          >
          <p
            v-if="model.readingDetail"
            role="status"
            >读取详情中…</p
          ><p
            v-if="model.detailError"
            role="alert"
            >{{ uiVisibleText(model.detailError) }}</p
          >
          <dl v-if="node"
            ><dt>节点</dt><dd>{{ node.name }} / {{ node.id }}</dd
            ><dt>坐标</dt><dd>{{ node.coordinate.join(', ') }}</dd
            ><dt>冻结状态 / 告警</dt
            ><dd
              >{{ uiCode(node.status) }} /
              {{ node.alert === null ? '未提供' : node.alert ? '是' : '否' }}</dd
            ></dl
          >
          <dl v-if="model.detail"
            ><dt>链路端点</dt><dd>{{ model.detail.link.a }} → {{ model.detail.link.b }}</dd
            ><dt>频率</dt><dd>{{ value(model.detail.link.frequency_khz, 'kHz') }}</dd
            ><dt>预测等级</dt><dd>{{ uiCode(model.detail.link.planned_state) }}</dd
            ><dt>实际设备</dt
            ><dd
              v-for="device in model.detail.endpoint_devices"
              :key="device.id"
              >{{ device.id }} · {{ value(device.tx_power_dbm, 'dBm') }} ·
              {{ value(device.antenna_height_m, 'm') }}</dd
            ><dt>实测观测</dt><dd>{{ uiVisibleText(model.detail.observation.message) }}</dd></dl
          >
          <template v-if="model.paths"
            ><p v-if="model.paths.paths_state === 'missing'">{{ uiVisibleText(model.paths.paths_message) }}</p
            ><dl
              v-for="route in model.paths.routes"
              :key="route.id"
              ><dt>{{ route.backup ? '备用路径' : '主路径' }}</dt
              ><dd>{{ route.node_ids.join(' → ') }}</dd
              ><dt>链路</dt><dd>{{ route.link_ids.join(' → ') }}</dd></dl
            ></template
          >
          <p
            v-if="model.surfaceError"
            role="alert"
            >{{ uiVisibleText(model.surfaceError) }}</p
          >
          <p
            v-if="!basemap && groundMessage"
            class="muted"
            >{{ uiVisibleText(groundMessage) }}</p
          >
        </aside>
      </div>
      <GisPlanOperations v-if="operations" ref="operationPanel" :key="model.network.identity.plan_id + ':' + model.network.identity.snapshot_id"
        :network="model.network" :services="operations" :current-resource-revision="currentResourceRevision" :session-generation="sessionGeneration" :plan-version="model.planVersion"
        :terrain-basemap="basemap" :initial-tab="initialTab" :selected-link-id="model.selectedLinkId" :baseline-coverage="frozenCoverage"
        @analysis-map="analysisMap = $event" @select-link="model.selectLink" @select-node="model.selectNode" @device-status="acceptDeviceStatus"
        @open-plan="emit('openPlan', $event)" @open-job="emit('openJob', $event)" />
    </template>
  </section>
</template>

<script setup lang="ts">
import { uiVisibleText, uiCode } from '../services/ui-copy';
import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue';
import MapCanvas from './MapCanvas.vue';
import { collaborationHttp } from '../services/http';
import type { FrozenCoverageCache, FrozenCoverageOverlay, FrozenCoverageDisplay } from '../types/frozen-coverage';
import GisPlanOperations from './GisPlanOperations.vue';
import {
  createGisFrozenPlanWorkspace,
  type GisFrozenPlanServices,
} from '../stores/gis-frozen-plan';
import { useTerrainBasemap } from '../composables/useTerrainBasemap';
import type { ApiPlan } from '../types/planning-api';
import type { CoverageDisplay } from '../types/coverage';
import type { GisPlanOperationServices } from '../types/gis-plan';
import type { PlanningPlanSummary } from '../types/planning-api';
import CoverageInterferenceView from './CoverageInterferenceView.vue';
import { applyCoverageView } from '../services/coverage-interference';
import type { CoverageInterferenceView as CoverageView } from '../types/frozen-coverage';
import { gisDeviceStatusKey, type GisDeviceStatusOverlay, type GisDeviceStatusRender } from '../maps/gis-device-status-layer';
const props = defineProps<{ services: GisFrozenPlanServices; sessionGeneration: number; operations?: GisPlanOperationServices; currentResourceRevision?: string; initialTab?: 'devices' | 'interference' }>();
const emit = defineEmits<{ openPlan: [value: { taskId: string; planId: string }]; openJob: [value: { taskId: string; jobId: string }] }>();
const analysisMap = ref(false);
const deviceStatus = shallowRef<GisDeviceStatusOverlay | null>(null);
const statusRender = shallowRef<GisDeviceStatusRender | null>(null);
function acceptStatusRender(value: GisDeviceStatusRender) {
  if (deviceStatus.value && value.key === gisDeviceStatusKey(deviceStatus.value) && !statusRender.value) statusRender.value = value;
}
watch(() => deviceStatus.value && gisDeviceStatusKey(deviceStatus.value), () => { statusRender.value = null; }, { flush: 'sync' });
watch(analysisMap, value => { if (value) statusRender.value = null; }, { flush: 'sync' });
function acceptDeviceStatus(value: GisDeviceStatusOverlay | null) {
  const network = model.network;
  deviceStatus.value = value && network && value.taskId === network.identity.task_id && value.planId === network.identity.plan_id
    && value.networkSnapshotId === network.identity.snapshot_id && value.anchor.resourceRevision === network.identity.resource_revision ? value : null;
}
const operationPanel = ref<InstanceType<typeof GisPlanOperations>>();
const model = reactive(createGisFrozenPlanWorkspace(props.services));
const searchText = ref(''),
  state = ref<ApiPlan['state'] | ''>(''),
  page = ref(1);
const showCoverage = ref(true), coverageDisplay = ref<CoverageDisplay>('auto');
// GIS 仅显示已有冻结覆盖；配置与计算保留在规划页，栅格沿用既有安全下载。
const coverageOverlay = computed(() => model.surface?.coverage ? { nodes: [], coverage: model.surface.coverage, snapshotId: model.surface.identity.snapshot_id } : null);
const coverageCache = shallowRef<FrozenCoverageCache | null>(null);
// 冻结覆盖默认计入方案冻结干扰源；默认显示干扰后有效覆盖，切换设备时保留所选视图。
const coverageView = ref<CoverageView>('effective');
const coverageDevice = ref('');
const frozenDisplay = ref<FrozenCoverageDisplay>('field');
const coverageNotice = ref('');
const coverageDevices = computed(() => coverageCache.value?.result?.devices.filter(row => row.status === 'COMPLETE') ?? []);
const frozenCoverage = computed<FrozenCoverageOverlay | null>(() => {
  const cache = coverageCache.value;
  if (!cache?.result || !coverageDevice.value) return null;
  const { bandwidth_selection_id: id, bandwidth_selection_hash: hash } = cache;
  return { anchor: cache.anchor, result: cache.result, deviceId: coverageDevice.value, display: frozenDisplay.value,
    ...(id && hash ? { bandwidthSelection: { selectionId: id, selectionHash: hash } } : {}) };
});
const viewedCoverage = computed(() => applyCoverageView(frozenCoverage.value, coverageCache.value?.interference, coverageView.value));
watch(() => [model.network?.identity, props.sessionGeneration] as const, async ([identity], _old, onCleanup) => {
  coverageCache.value = null;
  coverageDevice.value = '';
  coverageNotice.value = '';
  if (!identity) return;
  const controller = new AbortController();
  onCleanup(() => controller.abort());
  try {
    const cache = await collaborationHttp.frozenCoverage.getLatestCache!({
      planId: identity.plan_id, taskId: identity.task_id, snapshotId: identity.snapshot_id,
      resourceRevision: identity.resource_revision, context: 'gis', engineVersion: 'V01-6',
    }, controller.signal);
    if (controller.signal.aborted) return;
    if (cache.state === 'HIT' && cache.result) {
      coverageCache.value = cache;
      coverageDevice.value = coverageDevices.value[0]?.device_id ?? '';
    }
    if (!coverageDevice.value) coverageNotice.value = '此方案暂无可用的逐格接收功率，请在网络规划中计算覆盖。';
  } catch (error) {
    if (!controller.signal.aborted) coverageNotice.value = uiVisibleText(error instanceof Error ? error.message : '读取冻结覆盖失败');
  }
}, { immediate: true });
const labels = { SAVED: '已保存', REFERENCE: '参考方案', CONFIRMED: '已确认' };
const node = computed(() => model.network?.nodes.find((row) => row.id === model.selectedNodeId));
const value = (n: number | null, unit: string) => (n === null ? '未提供' : `${n} ${unit}`);
const { basemap, message: terrainMessage } = useTerrainBasemap(() => model.surface?.terrain, {
  enabled: () => !!model.network && !!model.surface,
  unavailableReason: () =>
    model.surface?.terrain_notice || model.surfaceError || '未提供可核验的冻结地形',
});
const groundMessage = computed(
  () =>
    terrainMessage.value || model.surfaceError || model.surface?.terrain_notice || '读取冻结地形中',
);
function load() {
  return model.queryPlans({
    pageNum: page.value,
    pageSize: 10,
    search: searchText.value || undefined,
    ...(state.value ? { state: state.value } : {}),
  });
}
function search() {
  page.value = 1;
  return load();
}
async function requestLeave() { return operationPanel.value ? operationPanel.value.requestLeave() : true; }
async function openPlan(row: PlanningPlanSummary) { if (await requestLeave()) await model.openPlan(row); }
async function closeNetwork() { if (await requestLeave()) model.closeNetwork(); }
async function openIdentity(input: { taskId: string; planId: string }) { return await requestLeave() && await model.openIdentity(input); }
watch(() => model.network, () => { analysisMap.value = false; deviceStatus.value = null; }, { flush: 'sync' });
function changePage(delta: number) {
  page.value += delta;
  return load();
}
watch(
  () => props.sessionGeneration,
  () => {
    model.stop();
    page.value = 1;
    searchText.value = '';
    state.value = '';
    void load();
  },
  { immediate: true },
);
onBeforeUnmount(model.stop);
defineExpose({ stop: model.stop, requestLeave, openIdentity });
</script>

<style scoped>
.status-render-anchor { margin: 0; padding: 8px 0; font-size: var(--font-control); overflow-wrap: anywhere; }
.frozen-workspace {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.catalog-tools {
  align-items: end;
  flex-wrap: wrap;
}
label {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.catalog-table {
  overflow: auto;
  max-height: 320px;
  scrollbar-gutter: stable;
}
table {
  width: 100%;
  border-collapse: collapse;
  font-size: 14px;
}
td,
th {
  padding: 9px 12px;
  text-align: left;
  border-bottom: 1px solid #2a4055;
  overflow-wrap: anywhere;
}
small {
  display: block;
  color: #95aec4;
  margin-top: 4px;
}
.snapshot-heading {
  flex-wrap: wrap;
  font-size: 14px;
  overflow-wrap: anywhere;
}
.frozen-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(240px, 320px);
  gap: 14px;
  min-width: 0;
}
.frozen-map {
  height: 560px;
  min-width: 0;
  position: relative;
  overflow: hidden;
  border: 1px solid #2a4055;
  border-radius: 6px;
}
.frozen-map :deep(.map-wrap) {
  height: 100%;
  min-height: 0;
}
.frozen-details {
  display: grid;
  align-content: start;
  gap: 12px;
  max-height: 560px;
  overflow: auto;
  scrollbar-gutter: stable;
}
.coverage-controls { display: grid; gap: 8px; }
.coverage-controls label { display: flex; flex-direction: row; flex-wrap: wrap; align-items: center; gap: 6px; }
dl {
  display: grid;
  gap: 5px;
  margin: 0;
  padding: 12px 0;
  border-top: 1px solid #2a4055;
}
dt {
  color: #95aec4;
  font-size: var(--font-body);
}
dd {
  margin: 0;
  overflow-wrap: anywhere;
}
@media (max-width: 850px) {
  .frozen-layout {
    grid-template-columns: minmax(0, 1fr);
  }
  .frozen-map {
    height: 420px;
  }
  .frozen-details {
    max-height: none;
  }
}
</style>
