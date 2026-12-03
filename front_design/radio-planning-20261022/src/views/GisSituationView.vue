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
      :frozen-coverage="interferenceOverlay ?? model.coverage"
      :interferences="model.interferences"
      :hover-preview="hoverContext"
      :show-coverage="model.showCoverage"
      :show-links="model.showLinks"
      collapsible-legend
      :show-roads="false"
    />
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
          <button class="btn primary" :disabled="model.busy" @click="model.refreshLatest">刷新当前转正态势</button>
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
        <p v-if="frame.example && model.exampleCoverageBusy" class="source-note" role="status">正在读取内置覆盖…</p>
        <p v-if="frame.example && model.exampleCoverageError" class="source-note" role="alert">{{ uiVisibleText(model.exampleCoverageError) }}
          <button type="button" class="btn small" @click="model.retryExampleCoverage">重试读取覆盖</button>
        </p>
        <p v-if="frame.coverage?.inherited_from_plan_id" class="source-note">覆盖已从同一冻结快照的候选作业承接。</p>
        <InterferenceCoverageControls v-if="!frame.example" :base="model.coverage" read-only @overlay="interferenceOverlay = $event" />
        <p v-if="model.showCoverage && model.coverage" class="source-note">{{ interferenceOverlay?.interference ? '已计入干扰：' + interferenceOverlay.interference.label : '无干扰基准覆盖' }}</p>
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
        <details class="plan-picker" @toggle="loadCatalog" @mouseenter="revealCatalog" @focusin="revealCatalog">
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
import { computed, inject, onBeforeUnmount, onMounted, reactive, ref, type Ref } from 'vue';
import Select from 'primevue/select';
import MapCanvas from '../components/MapCanvas.vue';
import InterferenceCoverageControls from '../components/InterferenceCoverageControls.vue';
import type { FrozenCoverageOverlay } from '../types/frozen-coverage';
import PlainTerrainMap from '../components/PlainTerrainMap.vue';
import { useGisSituation } from '../composables/useGisSituation';
import { env } from '../config/env';
const menuTarget = inject<Ref<HTMLElement | null>>('applicationMenuTarget', ref(null));
const embeddedModule = inject('embeddedModule', false);
const embeddedControlsTarget = ref<HTMLElement | null>(null);
const controlsTarget = computed(() => embeddedModule ? embeddedControlsTarget.value : menuTarget.value);
const model = reactive(useGisSituation());
const map = ref<InstanceType<typeof MapCanvas>>();
const interferenceOverlay = ref<FrozenCoverageOverlay | null>(null);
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
