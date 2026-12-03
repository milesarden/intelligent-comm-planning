<template>
  <section class="gis-situation" aria-label="GIS 态势只读地图">
    <PlainTerrainMap v-if="!env.unifiedTerrain && !plainWorkspace && terrainScene === 'plain'" />
    <template v-else>
    <MapCanvas
      ref="map"
      :stations="[]"
      resource-read
      gis-surface
      readonly-situation
      :frozen-network="frame.network"
      :terrain-basemap="frame.basemap"
      :frozen-coverage="activeCoverage"
      :comparison-coverage="comparisonCoverage"
      :interferences="displayedInterferences"
      :selected-id="selectedNodeId"
      @select-frozen-node="selectedNodeId = $event"
      :hover-preview="hoverContext"
      :show-coverage="model.showCoverage"
      :show-links="model.showLinks"
      collapsible-legend
      :show-roads="false"
    />
    <aside v-if="selectedNode" class="node-details" aria-label="节点配置" @keydown.esc="selectedNodeId = ''">
      <header><strong>{{ uiVisibleText(selectedNode.name) }}</strong>
        <button class="btn small" type="button" @click="selectedNodeId = ''">关闭</button>
      </header>
      <p>{{ frame.example ? '内置示例配置' : '已保存方案的冻结配置' }}</p>
      <dl>
        <dt>节点编号</dt><dd>{{ selectedNode.id }}</dd>
        <dt>经纬度</dt><dd>{{ selectedNode.coordinate[0].toFixed(6) }}°, {{ selectedNode.coordinate[1].toFixed(6) }}°</dd>
        <dt>类别</dt><dd>{{ nodeMobility[selectedNode.mobility ?? 'UNKNOWN'] }}</dd>
        <dt>快照状态</dt><dd>{{ nodeStatus[selectedNode.status ?? 'UNKNOWN'] }}{{ selectedNode.alert ? ' · 告警' : '' }}</dd>
        <dt>规划链路</dt><dd>{{ nodeLinks.length }} 条，其中备用 {{ nodeLinks.filter(link => link.backup).length }} 条</dd>
      </dl>
      <strong>设备配置（{{ nodeDevices.length }} 台）</strong>
      <p v-if="!nodeDevices.length">此节点暂无设备配置。</p>
      <details v-for="device in nodeDevices" :key="device.id" :open="nodeDevices.length === 1">
        <summary>{{ device.device_class === 'HF' ? '短波' : '超短波' }} · {{ device.id }}</summary>
        <dl>
          <dt>型号</dt><dd>{{ modelName(device.model_id) }}</dd>
          <dt>工作频率</dt><dd>{{ parameter(device.frequency_khz == null ? null : device.frequency_khz / 1000, 'MHz') }}</dd>
          <dt>发射功率</dt><dd>{{ parameter(device.tx_power_dbm, 'dBm') }}</dd>
          <dt>天线挂高</dt><dd>{{ parameter(device.antenna_height_m, 'm') }}</dd>
        </dl>
        <button v-if="coverageDevices.some(row => row.device_id === device.id)" class="btn small" type="button"
          @click="model.selectCoverageDevice(device.id)">查看覆盖</button>
      </details>
    </aside>
    <div class="situation-topbar">
      <div class="situation-messages">
        <div class="source-badge" :class="{ example: frame.example }" aria-live="polite">
          <span class="source-dot" />
          <div class="source-copy">
            <strong>{{ frame.label }}</strong>
            <span>{{ frame.example ? '内置示例 · 非实测' : frame.version + ' · 算法预测' }}</span>
          </div>
        </div>
        <p v-if="model.displayingLiveInterferences" class="interference-source-badge">干扰源已更新；规划链路仍为原计算结果</p>
        <span v-if="model.busy" class="read-status" role="status">正在核对态势来源…</span>
      </div>
      <details v-if="embeddedModule" class="embedded-map-settings">
        <summary>显示设置</summary>
        <div ref="embeddedControlsTarget" />
      </details>
    </div>
    <Teleport v-if="controlsTarget" :to="controlsTarget">
      <section class="situation-controls" aria-label="GIS 态势显示设置">
        <h2>态势显示</h2>
      <label v-if="embeddedModule && env.unifiedTerrain" class="terrain-scene-control">
        地形场景
        <select :value="plainWorkspace ? 'plain' : 'hills'" @change="openTerrainScene(($event.target as HTMLSelectElement).value)">
          <option value="hills">丘陵</option><option value="plain">平原</option>
        </select>
      </label>
        <label v-if="model.canAutoFollow" class="auto-follow"><input type="checkbox" :checked="model.autoFollow" @change="changeAutoFollow" />30 秒内自动跟随最新已转正方案和已保存干扰源</label>
        <p v-if="model.canAutoFollow && !model.autoFollow" class="source-note">自动跟随已暂停</p>
        <p v-if="model.lastCheckedAt" class="source-note">最近核对：{{ lastCheckedTime }}</p>
        <div class="control-actions">
          <button class="btn primary" :disabled="model.busy" @click="refreshSituation">刷新当前转正态势</button>
          <button class="btn" @click="map?.fitAll()">全域查看</button>
          <button class="btn" :disabled="!model.coverage" @click="map?.focusFrozenCoverage()">定位覆盖</button>
          <button class="btn" @click="map?.returnFrozenNetwork()">返回全网</button>
        </div>
        <p class="frame-label"><strong>{{ frame.label }}</strong><span>{{ frame.version }} · {{ frame.network.nodes.length }} 节点 / {{ frame.network.links.length }} 链路</span></p>
        <details class="source-note"><summary>来源详情</summary>
          <p>{{ uiVisibleText(frame.notice) }}</p>
          <p>{{ model.interferenceSourceLabel }}</p><p>{{ model.interferenceSourceDetails }}</p>
        </details>
        <button class="btn small" :disabled="model.busy" @click="model.showExample">查看内置受控示例</button>
        <div class="layer-options">
          <label><input v-model="model.showLinks" type="checkbox" />规划链路</label>
          <label><input v-model="model.showCoverage" type="checkbox" :disabled="!coverageDevices.length" />设备覆盖</label>
        </div>
        <label>设备覆盖
          <Select
            :model-value="model.selectedDeviceId" :options="coverageOptions" option-label="label" option-value="device_id"
            filter filter-placeholder="搜索站点、设备编号或频段" empty-filter-message="无匹配的设备"
            :disabled="!coverageOptions.length" placeholder="选择设备查看覆盖状态"
            @update:model-value="model.selectCoverageDevice"
          />
        </label>
        <!-- 示例对比常驻显示；切换设备不改写对比方式，也不自动切回示例设备。 -->
        <section v-if="frame.example && exampleDemoAvailable" class="example-demo" aria-label="新增干扰源的覆盖影响">
          <label>示例对比
            <select v-model="demoMode" class="input">
              <option value="before">无干扰基准覆盖</option>
              <option value="after">干扰后有效覆盖</option>
              <option value="difference">受扰损失对比</option>
            </select>
          </label>
          <template v-if="demoDeviceSelected">
            <p v-for="part in demo.computations" :key="part.freq_khz" class="source-note">
              {{ parameter(part.freq_khz / 1000, 'MHz') }} · 基准 {{ parameter(part.before_area_km2, 'km²') }}
              · 受扰后 {{ parameter(part.after_area_km2, 'km²') }} · 损失 {{ parameter(part.suppressed_area_km2, 'km²') }}
            </p>
            <p class="source-note">内置构造设备与同频干扰源，基于场景地形预计算。紫色为覆盖损失区。</p>
          </template>
          <p v-else class="source-note">
            新增干扰源的预计算对比仅适用于 {{ demoDeviceLabel }}；当前设备显示无干扰基准覆盖。
            <button type="button" class="btn small" @click="model.selectCoverageDevice(demo.deviceId)">切换到该设备</button>
          </p>
        </section>
        <label>叠加其他设备覆盖边界
          <Select :model-value="null" :options="comparisonOptions" option-label="label" option-value="device_id"
            filter filter-placeholder="搜索站点、设备编号或频段" empty-filter-message="无匹配的设备"
            :disabled="!comparisonOptions.length || model.comparisonIds.length >= comparisonColors.length"
            placeholder="选择要叠加的设备（最多 3 台）" @update:model-value="model.addComparison" />
        </label>
        <ul v-if="model.comparisonIds.length" class="comparison-list">
          <li v-for="(id, index) in model.comparisonIds" :key="id">
            <span class="comparison-swatch" :style="{ background: comparisonColors[index] }" />
            <span>{{ coverageOptions.find(option => option.device_id === id)?.label ?? id }}</span>
            <span v-if="model.comparisonPending.includes(id)">读取中</span>
            <button class="btn small" type="button" :aria-label="'移除 ' + id" @click="model.removeComparison(id)">移除</button>
          </li>
        </ul>
        <p v-if="model.comparisonError" class="source-note" role="alert">{{ uiVisibleText(model.comparisonError) }}</p>
        <p v-if="frame.example && model.exampleCoverageBusy" class="source-note" role="status">正在读取内置覆盖…</p>
        <p v-if="frame.example && model.exampleCoverageError" class="source-note" role="alert">{{ uiVisibleText(model.exampleCoverageError) }}
          <button type="button" class="btn small" @click="model.retryExampleCoverage">重试读取覆盖</button>
        </p>
        <p v-if="frame.coverage?.inherited_from_plan_id" class="source-note">覆盖已从同一冻结快照的候选作业承接。</p>
        <!-- 已保存方案的冻结覆盖默认计入方案冻结干扰源，直接切换三种覆盖视图。 -->
        <CoverageInterferenceView v-if="!frame.example && model.coverage" v-model="coverageView"
          :cache="frame.coverage" :device-id="model.selectedDeviceId" />
        <p v-if="model.showCoverage && model.coverage" class="source-note">{{ activeCoverage?.interference ? '已计入干扰：' + activeCoverage.interference.label : '无干扰基准覆盖' }}</p>
        <p v-if="selectedCoverageReason" class="source-note" role="status">{{ uiVisibleText(selectedCoverageReason) }}</p>
        <details v-if="!coverageDevices.length && !model.exampleCoverageBusy" class="source-note"><summary>暂无覆盖 · 查看计算方法</summary><p>
          {{ frame.example ? '当前内置示例暂无覆盖。可在主系统进入「网络规划」，为已保存方案计算设备覆盖。'
            : '本方案暂无可查看的覆盖结果。在「网络规划」打开同一保存版本，点击「进入覆盖计算」，在覆盖面板点击「计算冻结覆盖」。需要修改接收带宽时，先在面板中确认选择。计算完成后返回此处点击「刷新当前转正态势」。' }}
          <RouterLink v-if="!embeddedModule && !frame.example"
            :to="{ path: '/planning', query: { taskId: frame.network.identity.task_id, planId: frame.network.identity.plan_id } }">
            打开对应规划方案
          </RouterLink>
        </p></details>
        <label>覆盖表达
          <select v-model="model.coverageDisplay" class="input" :disabled="!coverageDevices.length">
            <option value="field">场强分级（dBm）</option><option value="boundary">覆盖边界</option>
          </select>
        </label>
        <details ref="planPicker" class="plan-picker" @toggle="loadCatalog" @mouseenter="revealCatalog" @focusin="revealCatalog">
          <summary @click.prevent="revealCatalog">切换已保存方案</summary>
          <button class="text-link" type="button" @click="hideCatalog">收起方案列表</button>
          <p v-if="model.catalogError" role="alert">{{ uiVisibleText(model.catalogError) }} · 当前态势保留</p>
          <p v-if="model.listing" role="status">读取方案目录中…</p>
          <button v-for="plan in model.catalog?.items ?? []" :key="plan.id" class="plan-option" :disabled="model.busy" @click="model.openPlan(plan)">
            <strong>{{ plan.name }} · {{ plan.version }}</strong><span>{{ stateLabels[plan.state] }} · {{ plan.savedAt }}</span>
          </button>
          <p v-if="model.catalog?.total === 0">暂无已保存方案，内置示例仍可查看。</p>
          <div v-if="model.catalog" class="control-actions">
            <button class="btn small" :disabled="model.listing || model.catalog.pageNum <= 1" @click="model.queryPlans(model.catalog.pageNum - 1)">上一页</button>
            <span>第 {{ model.catalog.pageNum }} 页</span>
            <button class="btn small" :disabled="model.listing || model.catalog.pageNum * model.catalog.pageSize >= model.catalog.total" @click="model.queryPlans(model.catalog.pageNum + 1)">下一页</button>
          </div>
        </details>
      </section>
    </Teleport>
    </template>
    <div class="map-footnotes">
      <template v-if="plainWorkspace || terrainScene === 'hills'">
        <p v-if="model.error" class="map-notice error" role="alert">{{ uiVisibleText(model.error) }}</p>
        <p v-else-if="model.notice" class="map-notice" role="status">{{ uiVisibleText(model.notice) }}</p>
      </template>
      <span v-if="!env.unifiedTerrain && plainWorkspace" class="terrain-scene-control">地形场景　平原</span>
      <label v-else-if="!env.unifiedTerrain" class="terrain-scene-control">
        地形场景
        <select v-model="terrainScene">
          <option value="hills">丘陵</option>
          <option value="plain">平原</option>
        </select>
      </label>
    </div>
  </section>
</template>

<script setup lang="ts">
import { uiVisibleText } from '../services/ui-copy';
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, watch, type Ref } from 'vue';
import Select from 'primevue/select';
import MapCanvas from '../components/MapCanvas.vue';
import CoverageInterferenceView from '../components/CoverageInterferenceView.vue';
import { applyComparisonView, applyCoverageView } from '../services/coverage-interference';
import type { CoverageInterferenceView as CoverageView, FrozenCoverageOverlay } from '../types/frozen-coverage';
import PlainTerrainMap from '../components/PlainTerrainMap.vue';
import { comparisonColors, useGisSituation } from '../composables/useGisSituation';
import hillsDemo from '../config/gis-example-interference-hills.json';
import plainDemo from '../config/gis-example-interference-plain.json';
import type { InterferenceSource } from '../types/domain';
import type { FrozenCoverageFeature } from '../types/frozen-coverage';
import { env } from '../config/env';
const menuTarget = inject<Ref<HTMLElement | null>>('applicationMenuTarget', ref(null));
const embeddedModule = inject('embeddedModule', false);
const embeddedControlsTarget = ref<HTMLElement | null>(null);
const controlsTarget = computed(() => embeddedModule ? embeddedControlsTarget.value : menuTarget.value);
const model = reactive(useGisSituation());
const map = ref<InstanceType<typeof MapCanvas>>();
// 已保存方案默认显示计入方案冻结干扰源后的有效覆盖；切换设备时保留所选视图。
const coverageView = ref<CoverageView>('effective');
const terrainScene = ref<'hills' | 'plain'>('hills');
const plainWorkspace = env.plainTerrain;
function openTerrainScene(scene: string) {
  if (scene !== 'plain' && scene !== 'hills') return;
  const target = new URL(scene === 'plain' ? '/scenes/plain/' : '/', window.location.origin);
  target.searchParams.set('scene', scene);
  target.hash = '/embed/situation';
  window.location.assign(target);
}
const frame = computed(() => model.frame);
const planPicker = ref<HTMLDetailsElement>();
async function refreshSituation() {
  const refresh = model.refreshLatest();
  if (planPicker.value) planPicker.value.open = true;
  await refresh;
}
const selectedNodeId = ref('');
watch(() => frame.value.key, () => { selectedNodeId.value = ''; });
const selectedNode = computed(() => frame.value.network.nodes.find(node => node.id === selectedNodeId.value));
const nodeDevices = computed(() => frame.value.network.devices.filter(device => device.station_id === selectedNodeId.value));
const nodeLinks = computed(() => frame.value.network.links.filter(link => link.a === selectedNodeId.value || link.b === selectedNodeId.value));
const nodeStatus = { NORMAL: '正常', OFFLINE: '离线', FAULT: '故障', UNKNOWN: '未提供' };
const nodeMobility = { FIXED: '固定站', VEHICLE: '车载', MANPACK: '背负', UNKNOWN: '未提供' };
function modelName(id: string) {
  return model.exampleModels.find(row => frame.value.example && row.id === id)?.name || id || '未提供';
}
function parameter(value: number | null, unit: string) {
  return value == null ? '未提供' : value.toLocaleString('zh-CN', { maximumFractionDigits: 3 }) + ' ' + unit;
}

const demo = plainWorkspace ? plainDemo : hillsDemo;
// 对比方式由用户选择并保持；默认不改变原有基准覆盖显示。
const demoMode = ref<'before' | 'after' | 'difference'>('before');
const exampleDemoAvailable = computed(() => model.exampleIndex?.devices.some(
  entry => entry.id === demo.deviceId && entry.sha256 === demo.baselineSha && entry.status === 'COMPLETE',
) ?? false);
const demoDeviceSelected = computed(() => model.selectedDeviceId === demo.deviceId);
const demoDeviceLabel = computed(() => coverageOptions.value.find(option => option.device_id === demo.deviceId)?.label ?? demo.deviceId);
const exampleDemoOverlay = computed<FrozenCoverageOverlay | null>(() => {
  const base = model.coverage;
  if (!base || !frame.value.example || !exampleDemoAvailable.value ||
    base.deviceId !== demo.deviceId || demoMode.value === 'before') return null;
  const device = base.result.devices.find(row => row.device_id === demo.deviceId);
  if (!device) return null;
  const before = device.computations.flatMap(part => part.geojson.features);
  const loss: FrozenCoverageFeature[] = [];
  const computations = device.computations.map(part => {
    const cells = demo.computations.find(row => row.freq_khz === part.freq_khz)?.cells;
    const lookup = new Map(cells?.map(([x, y, margin, lost]) => [`${x},${y}`, { margin: Number(margin), lost: lost === true }]));
    const features = part.geojson.features.flatMap(feature => {
      const cell = lookup.get(`${feature.properties.gx},${feature.properties.gy}`);
      if (!cell) return [];
      if (cell.lost) { loss.push(feature); return []; }
      const strength_class = cell.margin >= 20 ? 'STRONG' : cell.margin >= 10 ? 'MEDIUM' : 'WEAK';
      const effective: FrozenCoverageFeature = {
        ...feature, properties: { ...feature.properties, margin_db: cell.margin, strength_class },
      };
      return [effective];
    });
    return { ...part, geojson: { ...part.geojson, features } };
  });
  return { ...base, result: { ...base.result, devices: [{ ...device, computations }] },
    interference: { label: demo.source.name, compare: demoMode.value === 'difference', before, loss } };
});
const activeCoverage = computed(() => frame.value.example ? exampleDemoOverlay.value ?? model.coverage
  : applyCoverageView(model.coverage, frame.value.coverage?.interference, coverageView.value));
const comparisonCoverage = computed<FrozenCoverageOverlay[]>(() => frame.value.example ? model.comparisonCoverage
  : model.comparisonCoverage.map(row => applyComparisonView(row, frame.value.coverage?.interference, coverageView.value)));
const displayedInterferences = computed<InterferenceSource[]>(() => {
  if (!exampleDemoOverlay.value) return model.interferences;
  const item = demo.source;
  return [...model.interferences, { id: item.interference_id, name: item.name, coordinate: [item.lon, item.lat],
    elevationM: null, antennaHeightM: item.antenna_height_m, centerFreqKhz: item.center_freq_khz,
    bandwidthKhz: item.bandwidth_khz, txPowerDbm: item.tx_power_dbm, antennaGainDbi: item.antenna_gain_dbi,
    interferenceType: item.interference_type, patternType: item.pattern_type, azimuthDeg: null,
    dutyCycle: item.duty_cycle, active: item.active, origin: 'SOURCE' }];
});
const hoverContext = computed(() => ({ key: frame.value.key + ':' + (model.displayingLiveInterferences ? model.liveInterferences?.revision : 'frozen'),
  source: '节点/设备：' + (frame.value.example ? '内置示例 · 冻结规划参数 · 非实测' : '已保存冻结规划参数 · 非实测') + '；' + model.interferenceSourceLabel,
  models: frame.value.example ? model.exampleModels : [] }));
const lastCheckedTime = computed(() => model.lastCheckedAt ? new Date(model.lastCheckedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '');
function changeAutoFollow(event: Event) { model.setAutoFollow((event.target as HTMLInputElement).checked); }
const coverageResults = computed(() => frame.value.example
  ? (model.exampleIndex?.devices ?? []).map(row => ({ device_id: row.id, node_id: '', band: '', status: row.status, reasons: row.reasons }))
  : frame.value.coverage?.result?.devices ?? []);
const coverageDevices = computed(() => coverageResults.value.filter(device => device.status === 'COMPLETE'));
const coverageOptions = computed(() => {
  const results = new Map(coverageResults.value.map(device => [device.device_id, device]));
  const stations = new Map(frame.value.network.nodes.map(node => [node.id, node.name]));
  const ids = new Set(frame.value.network.devices.map(device => device.id));
  return [
    ...frame.value.network.devices.map(device => ({ id: device.id, station: device.station_id, band: device.device_class })),
    ...coverageResults.value.filter(row => !ids.has(row.device_id)).map(row => ({ id: row.device_id, station: row.node_id, band: row.band })),
  ].map(device => {
    const result = results.get(device.id);
    const complete = result?.status === 'COMPLETE';
    const reason = complete ? '' : result?.reasons.join('；') || '该设备暂无已保存的覆盖结果';
    return { device_id: device.id, reason, label: `${device.id} · ${stations.get(device.station) ?? device.station} · ${device.band || '频段未提供'} · ${complete ? '已计算' : '暂无覆盖'}` };
  });
});
const comparisonOptions = computed(() => coverageOptions.value.filter(row => !row.reason
  && row.device_id !== model.selectedDeviceId && !model.comparisonIds.includes(row.device_id)));
const selectedCoverageReason = computed(() => coverageOptions.value.find(row => row.device_id === model.selectedDeviceId)?.reason);
const stateLabels = { SAVED: '已保存', CONFIRMED: '已确认', REFERENCE: '未达标参考' };
function loadCatalog(event: Event) {
  if ((event.target as HTMLDetailsElement).open && !model.catalog && !model.listing) void model.queryPlans();
}
function revealCatalog(event: Event) {
  const picker = (event.currentTarget as HTMLElement).closest('details');
  if (!picker) return;
  picker.open = true;
  if (!model.catalog && !model.listing) void model.queryPlans();
}
function hideCatalog(event: Event) {
  const picker = (event.currentTarget as HTMLElement).closest('details');
  if (picker) picker.open = false;
}
let active = true;
onBeforeUnmount(() => { active = false; });
onMounted(async () => {
  model.startAutoRefresh();
  await model.initialize();
  // 先保留可见示例，地形就绪后立即只读核对；不恢复用户已暂停的跟随。
  if (active && model.autoFollow && !model.lastCheckedAt && !model.busy) await model.refreshLatest();
});
</script>

<style scoped>
.gis-situation { position: relative; width: 100%; height: 100%; min-height: 0; overflow: hidden; background: #081621; }
.node-details { position: absolute; z-index: 10; top: 96px; left: 12px; width: min(305px, calc(100% - 24px));
  max-height: calc(100% - 155px); overflow: auto; background: var(--panel, #f7faff); color: var(--text, #193149);
  border: 1px solid #829eb6; border-radius: 6px; padding: 10px; box-shadow: 0 6px 20px #001a3140; }
.node-details header, .comparison-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.node-details dl { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 12px; }
.node-details dd { margin: 0; overflow-wrap: anywhere; }
.node-details details { padding: 6px 0; border-top: 1px solid #829eb670; }
.example-demo { display: grid; gap: 5px; }
.comparison-list { list-style: none; padding: 0; margin: 0; }
.comparison-list li { justify-content: flex-start; }
.comparison-list li button { margin-left: auto; }
.comparison-swatch { flex: 0 0 16px; height: 3px; }
.gis-situation :deep(.map-wrap) { min-height: 0; height: 100%; }
.map-footnotes {
  position: absolute;
  left: 16px;
  bottom: 50px;
  z-index: 8;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  max-width: min(540px, calc(100% - 32px));
  pointer-events: none;
}
.terrain-scene-control {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  border: 1px solid #386179;
  border-radius: 5px;
  background: #0c1a2bf0;
  color: #dce7f5;
  font-size: var(--font-control);
  pointer-events: auto;
}
.terrain-scene-control select {
  padding: 3px 7px;
  border: 1px solid #476984;
  border-radius: 3px;
  background: #142b42;
  color: inherit;
  font: inherit;
  color-scheme: dark;
}
.embedded-map-settings .terrain-scene-control {
  background: transparent;
  border: 0;
  padding: 0;
  color: #24354b;
}
.embedded-map-settings .terrain-scene-control select {
  background: #fff;
  border-color: #cbd5e1;
  color: #24354b;
  color-scheme: light;
}
.auto-follow input, .layer-options label input {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  min-height: 0;
  margin: 0;
}
.situation-topbar {
  position: absolute;
  inset: 16px 16px auto 76px;
  z-index: 35;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  gap: 8px;
  pointer-events: none;
}
.situation-messages { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; }
.embedded-map-settings {
  justify-self: end;
  box-sizing: border-box;
  width: max-content;
  color: #dce7f5;
  border: 1px solid #386179;
  border-radius: 7px;
  background: #0c1d2f;
  box-shadow: 0 8px 24px #0004;
  pointer-events: auto;
}
.embedded-map-settings > summary { cursor: pointer; padding: 9px 12px; font-size: var(--font-control); font-weight: 600; }
.embedded-map-settings[open] { width: min(340px, 45vw); max-height: calc(100dvh - 100px); overflow: auto; }
.embedded-map-settings .situation-controls { padding:0 14px 14px; margin:0; border:0; }
.coverage-legend-position { position: absolute; right: 18px; bottom: 40px; max-width: min(310px, calc(100% - 36px)); }
.source-badge, .interference-source-badge, .read-status {
  max-width: 100%;
  box-sizing: border-box;
  margin: 0;
  overflow-wrap: anywhere;
  font-size: var(--font-control);
  line-height: 1.45;
}
.source-badge { display: flex; gap: 8px; align-items: flex-start; padding: 8px 11px; border: 1px solid #386179; border-radius: 7px; background: #091b2bf2; color: #c7e0ee; }
.source-copy { display: flex; flex-wrap: wrap; gap: 2px 9px; min-width: 0; }
.source-copy > span { color: #afc8d9; }
.source-dot { flex: 0 0 6px; height: 6px; margin-top: .5em; border-radius: 50%; background: #6acebb; }
.interference-source-badge { padding: 5px 9px; border: 1px solid #79643d; border-radius: 6px; background: #142332ed; color: #e4c88e; }
.example .source-dot { background: #ecc582; }
.map-notice { margin: 0; padding: 9px 12px; border: 1px solid #416176; border-radius: 6px; background: #0b2032ed; color: #c7dfef; font-size: var(--font-control); line-height: 1.7; }
.map-notice.error { border-color: #876745; color: #efc68f; }
.read-status { padding: 5px 9px; border-radius: 6px; background: #0b2032ed; color: #b4d8f0; }
.situation-controls { display: grid; gap: 12px; border-top: 1px solid #2f455b; padding-top: 14px; margin-top: 14px; font-size: var(--font-control); }
h2 { margin: 0; color: #e2eff8; font-size: 14px; }
.control-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.frame-label { display: grid; gap: 5px; margin: 0; line-height: 1.7; }
.frame-label span, .source-note { color: #91acbf; }
.source-note { margin: 0; font-size: var(--font-secondary); line-height: 1.8; }
.layer-options { display: flex; flex-wrap: wrap; gap: 13px; }
label { display: grid; gap: 6px; min-width: 0; color: #bed4e3; }
.layer-options label { display: flex; flex-direction: row; align-items: center; gap: 6px; }
.auto-follow { display: flex; flex-direction: row; align-items: flex-start; gap: 7px; line-height: 1.7; }
.input { min-width: 0; width: 100%; }
.plan-picker summary { cursor: pointer; color: #92cce9; padding: 8px 0; }
.plan-option { width: 100%; display: grid; text-align: left; gap: 5px; background: #142d40; border: 1px solid #2d4c62; border-radius: 5px; padding: 9px; color: #c9e0ee; margin: 6px 0; cursor: pointer; }
.plan-option span { color: #98b6c9; font-size: var(--font-caption); }
.plan-option:hover { border-color: #6ca5c5; }
@media (max-width: 650px) {
  .situation-topbar { inset: 12px 12px auto 64px; }
  .embedded-map-settings[open] { grid-column: 1 / -1; width: min(340px, 100%); max-height: max(96px, calc(100dvh - 170px)); }
}
@media (max-width: 420px) {
  .situation-topbar { grid-template-columns: minmax(0, 1fr); }
}
</style>
