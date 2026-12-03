import { computed, onBeforeUnmount, ref, shallowRef } from 'vue';
import example from '../config/gis-situation-example.json';
import plainExample from '../config/gis-situation-example-plain.json';
import { createExampleCoverageSource, type ExampleCoverageIndex } from '../services/example-coverage';
import plainTerrain from '../assets/terrain/plain.json';
import { env } from '../config/env';
import { previewService } from '../services';
import { collaborationHttp } from '../services/http';
import { readGisNetwork } from '../services/gis-plan-validation';
import { loadTerrainBasemap, type TerrainBasemap } from '../services/terrain-basemap';
import { createGisReadPoller } from '../services/gis-read-poller';
import type { GisNetwork, GisPlanServices } from '../types/gis-plan';
import type { FrozenCoverageCache, FrozenCoverageClient, FrozenCoverageOverlay } from '../types/frozen-coverage';
import type { ApiPage } from '../types/task-api';
import type { PlanningPlanSummary, SavedPlanningPlansQuery } from '../types/planning-api';
import type { ResourceReadServices, ResourceTerrain } from '../types/resource-read';
import type { InterferenceSource } from '../types/domain';

export const comparisonColors = ['#ffb339', '#c592ff', '#ff7498'] as const;

export interface GisSituationFrame {
  key: string;
  label: string;
  version: string;
  example: boolean;
  network: GisNetwork;
  terrain: ResourceTerrain;
  basemap: TerrainBasemap | null;
  coverage: FrozenCoverageCache | null;
  interferences: InterferenceSource[];
  notice: string;
}
export interface GisSituationServices {
  queryPlans(input: SavedPlanningPlansQuery): Promise<ApiPage<PlanningPlanSummary>>;
  plans: Pick<GisPlanServices, 'getNetwork' | 'getSurface'>;
  getCoverage?: FrozenCoverageClient['getLatestCache'];
  terrain?: typeof loadTerrainBasemap;
  resources?: Pick<ResourceReadServices, 'loadResourceReadContext' | 'queryResourceInterferences'>;
}
export interface GisSavedInterferences {
  revision: string; source: string; updatedAt: string; sources: InterferenceSource[];
}

// 本地态势先呈现，随后真实方案跟随独立核对，二者都不触发计算或写入。
export function gisExampleFrame(plain = false): GisSituationFrame {
  const source = plain ? plainExample : example;
  const network = readGisNetwork(source.network, {
    planId: source.network.identity.plan_id,
    taskId: source.network.identity.task_id,
  });
  const terrain = { ...source.terrain, bounds: [...source.terrain.bounds] as ResourceTerrain['bounds'] };
  const [west, south, east, north] = terrain.bounds;
  const [plainWest, plainSouth, plainEast, plainNorth] = plainTerrain.extent;
  if (plain && (terrain.sourceSha256 !== plainTerrain.sourceSha256 ||
    west > plainWest || south > plainSouth || east < plainEast || north < plainNorth)) {
    throw new Error('平原默认态势与平原 DEM 范围或版本不匹配。');
  }
  return {
    key: network.identity.snapshot_id,
    label: source.label,
    version: source.version,
    example: true,
    network,
    terrain,
    basemap: null,
    coverage: null,
    interferences: source.interferences.map(row => ({ ...row, origin: 'SOURCE', coordinate: [...row.coordinate] as [number, number] })),
    notice: source.notice,
  };
}

const reasonText = (reason: unknown) => reason instanceof Error ? reason.message : '读取失败，请重试';
function planNotice(network: GisNetwork, state: PlanningPlanSummary['state'], sourceChanged = network.identity.source_changed) {
  return '构造数据 · 算法预测 · 非实测。' +
    (sourceChanged ? ' 来源已变化，按原冻结版本显示。' : '') +
    (state === 'REFERENCE' ? ' 未达标参考方案。' : '') +
    (network.interferences_notice ? ' ' + network.interferences_notice
      : network.interferences ? '' : ' 该历史方案未冻结干扰源，未借用当前资源替代。');
}

// 新帧的网络、地形和覆盖只在核对完毕后一起发布；失败及迟到响应均不清空已显示的帧。
export function createGisSituation(services?: GisSituationServices, plain = false,
  exampleSource?: ReturnType<typeof createExampleCoverageSource>) {
  const frame = shallowRef<GisSituationFrame>(gisExampleFrame(plain));
  const exampleModels = (plain ? plainExample : example).models;
  const catalog = shallowRef<ApiPage<PlanningPlanSummary> | null>(null);
  const busy = ref(false), listing = ref(false), error = ref(''), notice = ref(''), catalogError = ref('');
  const selectedDeviceId = ref(''), coverageDisplay = ref<'strength' | 'field' | 'boundary'>('field');
  const showCoverage = ref(false), showLinks = ref(true);
  const autoFollow = ref(!!services), lastCheckedAt = ref<number | null>(null);
  const useLiveInterferences = ref(false);
  const liveInterferences = shallowRef<GisSavedInterferences | null>(null);
  const canAutoFollow = !!services;
  let alive = true, serial = 0, listSerial = 0;
  let loadedPlanSignature = '';
  const exampleIndex = shallowRef<ExampleCoverageIndex | null>(null);
  const exampleResult = shallowRef<FrozenCoverageCache | null>(null);
  const comparisonIds = ref<string[]>([]);
  const comparisonCaches = shallowRef(new Map<string, FrozenCoverageCache>());
  const comparisonPending = ref<string[]>([]);
  const comparisonError = ref('');
  const comparisonReads = new Map<string, AbortController>();

  function removeComparison(id: string) {
    comparisonReads.get(id)?.abort();
    comparisonReads.delete(id);
    comparisonIds.value = comparisonIds.value.filter(value => value !== id);
    comparisonPending.value = comparisonPending.value.filter(value => value !== id);
    const remaining = new Map(comparisonCaches.value);
    remaining.delete(id);
    comparisonCaches.value = remaining;
  }

  function clearComparisons() {
    for (const id of comparisonIds.value) removeComparison(id);
    comparisonError.value = '';
  }

  async function addComparison(id: string | null) {
    if (!id || id === selectedDeviceId.value || comparisonIds.value.includes(id)
      || comparisonIds.value.length >= comparisonColors.length) return;
    if (!frame.value.example) {
      if (frame.value.coverage?.result?.devices.some(row => row.device_id === id && row.status === 'COMPLETE')) {
        comparisonIds.value = [...comparisonIds.value, id];
        showCoverage.value = true;
      }
      return;
    }
    const catalog = exampleIndex.value;
    const entry = catalog?.devices.find(row => row.id === id && row.status === 'COMPLETE');
    if (!entry || !catalog || !exampleSource) return;
    comparisonIds.value = [...comparisonIds.value, id];
    showCoverage.value = true;
    comparisonError.value = '';
    const controller = new AbortController();
    comparisonReads.set(id, controller);
    comparisonPending.value = [...comparisonPending.value, id];
    try {
      const result = exampleCache.get(id) ?? await exampleSource.device(catalog, entry, controller.signal);
      if (!controller.signal.aborted) comparisonCaches.value = new Map(comparisonCaches.value).set(id, result);
    } catch (reason) {
      if (!controller.signal.aborted) {
        removeComparison(id);
        comparisonError.value = reasonText(reason);
      }
    } finally {
      if (comparisonReads.get(id) === controller) {
        comparisonReads.delete(id);
        comparisonPending.value = comparisonPending.value.filter(value => value !== id);
      }
    }
  }
  const exampleCoverageBusy = ref(false), exampleCoverageError = ref('');
  const exampleCache = new Map<string, FrozenCoverageCache>();
  let indexRead: AbortController | undefined, deviceRead: AbortController | undefined;
  async function loadExampleCoverageIndex() {
    if (!exampleSource || !frame.value.example || exampleIndex.value || indexRead) return;
    const controller = new AbortController();
    indexRead = controller;
    exampleCoverageError.value = ''; exampleCoverageBusy.value = true;
    try {
      const catalog = await exampleSource.index(frame.value.network, controller.signal);
      if (!controller.signal.aborted) exampleIndex.value = catalog;
    } catch (reason) {
      if (!controller.signal.aborted) exampleCoverageError.value = reasonText(reason);
    } finally {
      if (indexRead === controller) { indexRead = undefined; exampleCoverageBusy.value = false; }
    }
  }
  async function selectCoverageDevice(id: string | null) {
    deviceRead?.abort(); deviceRead = undefined;
    if (id) removeComparison(id);
    selectedDeviceId.value = id ?? '';
    exampleResult.value = null; exampleCoverageError.value = '';
    const example = frame.value.example, catalog = exampleIndex.value;
    const available = (example ? catalog?.devices.find(row => row.id === id) :
      frame.value.coverage?.result?.devices.find(row => row.device_id === id));
    showCoverage.value = available?.status === 'COMPLETE' || comparisonIds.value.length > 0;
    if (!example || !id || !exampleSource || !catalog || !showCoverage.value) {
      if (!indexRead) exampleCoverageBusy.value = false;
      return;
    }
    const cached = exampleCache.get(id);
    if (cached) { exampleResult.value = cached; exampleCoverageBusy.value = false; return; }
    const controller = new AbortController(), entry = catalog.devices.find(row => row.id === id)!;
    deviceRead = controller; exampleCoverageBusy.value = true;
    try {
      const result = await exampleSource.device(catalog, entry, controller.signal);
      if (controller.signal.aborted || !frame.value.example || selectedDeviceId.value !== id) return;
      if (exampleCache.size >= 12) exampleCache.delete(exampleCache.keys().next().value!);
      exampleCache.set(id, result); exampleResult.value = result;
    } catch (reason) {
      if (!controller.signal.aborted) exampleCoverageError.value = reasonText(reason);
    } finally {
      if (deviceRead === controller) { deviceRead = undefined; exampleCoverageBusy.value = false; }
    }
  }
  function retryExampleCoverage() {
    if (exampleIndex.value) void selectCoverageDevice(selectedDeviceId.value);
    else void loadExampleCoverageIndex();
  }
  let read: AbortController | undefined, listRead: AbortController | undefined;
  const terrainLoader = services?.terrain ?? loadTerrainBasemap;

  function begin() {
    read?.abort();
    const controller = new AbortController(), owner = ++serial;
    read = controller;
    busy.value = true; error.value = ''; notice.value = '';
    return { controller, valid: () => alive && serial === owner && !controller.signal.aborted };
  }
  function replace(next: GisSituationFrame, preserveSelection = false) {
    const previous = frame.value;
    frame.value = next;
    if (previous.example !== next.example || previous.key !== next.key) {
      clearComparisons();
      deviceRead?.abort(); deviceRead = undefined; exampleResult.value = null;
      exampleCoverageError.value = ''; exampleCoverageBusy.value = !!indexRead;
    }
    const sameExample = next.example && previous.example && previous.key === next.key;
    if (!sameExample) {
      const available = next.coverage?.result?.devices.filter(d => d.status === 'COMPLETE') ?? [];
      if (!preserveSelection || !available.some(device => device.device_id === selectedDeviceId.value)) {
        selectedDeviceId.value = preserveSelection ? '' : (available.find(d => d.band === 'HF') ?? available[0])?.device_id ?? '';
        showCoverage.value = false;
      }
    }
    if (previous.basemap !== next.basemap) previous.basemap?.dispose();
  }
  async function initialize() {
    const token = begin(), initial = frame.value;
    void loadExampleCoverageIndex();
    let basemap: TerrainBasemap | undefined;
    try {
      basemap = await terrainLoader(initial.terrain, globalThis.fetch, import.meta.env.BASE_URL, token.controller.signal);
      if (!token.valid()) { basemap.dispose(); return; }
      replace({ ...initial, basemap });
    } catch (reason) {
      if (token.valid()) error.value = `示例地形尚未显示：${reasonText(reason)}。示例点线已保留。`;
    } finally { if (token.valid()) busy.value = false; }
  }
  async function readPlan(row: PlanningPlanSummary, token: ReturnType<typeof begin>) {
    if (!services) throw new Error('当前数据模式只提供内置受控示例');
    const query = { taskId: row.taskId, planId: row.id };
    const network = await services.plans.getNetwork(query, token.controller.signal);
    if (!token.valid()) return;
    const frozen = { ...query, snapshotId: network.identity.snapshot_id };
    const surface = await services.plans.getSurface(frozen, network, token.controller.signal);
    if (!token.valid()) return;
    if (!surface.terrain) throw new Error(surface.terrain_notice || '该方案未提供可核验的冻结 DEM');
    const terrain = surface.terrain;
    const current = frame.value;
    const sameTerrain = current.terrain.sourceSha256 === terrain.sourceSha256
      && terrain.bounds.every((coordinate, index) => coordinate === current.terrain.bounds[index]);
    let loaded: TerrainBasemap | undefined;
    try {
      const basemap = sameTerrain && current.basemap
        ? current.basemap
        : (loaded = await terrainLoader(terrain, globalThis.fetch, import.meta.env.BASE_URL, token.controller.signal));
      if (!token.valid()) { loaded?.dispose(); return; }
      const coverage = services.getCoverage ? await services.getCoverage({
        ...frozen, context: 'gis', resourceRevision: network.identity.resource_revision, engineVersion: 'V01-6',
      }, token.controller.signal) : null;
      if (!token.valid()) { loaded?.dispose(); return; }
      const sources = network.interferences;
      return { key: network.identity.snapshot_id, label: row.name, version: row.version,
        example: false, network, terrain, basemap, coverage,
        interferences: sources ?? [],
        notice: planNotice(network, row.state) } satisfies GisSituationFrame;
    } catch (reason) { loaded?.dispose(); throw reason; }
  }
  async function openPlan(row: PlanningPlanSummary) {
    pauseFollowing();
    const token = begin(), captured = { ...row };
    try {
      const next = await readPlan(captured, token);
      if (next && token.valid()) {
        replace(next); useLiveInterferences.value = false; loadedPlanSignature = planSignature(captured);
        if (!next.coverage?.result) notice.value = '该方案暂无已保存的 V6 地形覆盖；未绘制推测覆盖。';
      } else if (next?.basemap && next.basemap !== frame.value.basemap) next.basemap.dispose();
    }
    catch (reason) { if (token.valid()) error.value = `${reasonText(reason)}。当前态势已保留。`; }
    finally { if (token.valid()) busy.value = false; }
  }
  const planSignature = (row: PlanningPlanSummary) => JSON.stringify([row.taskId, row.id, row.version, row.state]);
  async function readSavedInterferences(token: ReturnType<typeof begin>) {
    if (!services?.resources) return undefined;
    const context = await services.resources.loadResourceReadContext({ context: 'gis', signal: token.controller.signal });
    if (!token.valid()) return;
    if (liveInterferences.value?.revision === context.revision) return liveInterferences.value;
    const sources: InterferenceSource[] = [];
    let total: number | undefined;
    for (let pageNum = 1; ; pageNum++) {
      const page = await services.resources.queryResourceInterferences({ context: 'gis', revision: context.revision,
        pageNum, pageSize: 50, sort: 'id', order: 'asc', signal: token.controller.signal });
      if (!token.valid()) return;
      if (page.revision !== context.revision || total !== undefined && total !== page.total)
        throw new Error('已保存干扰源版本在读取期间发生变化');
      total = page.total;
      for (const row of page.items) {
        if (!row.origin) throw new Error(`干扰源 ${row.id} 的来源未提供`);
        const { kind: _kind, ...source } = row;
        sources.push({ ...source, origin: row.origin, coordinate: [...row.coordinate] });
      }
      if (pageNum * page.pageSize >= page.total) break;
      if (!page.items.length) throw new Error('已保存干扰源分页不完整');
    }
    if (sources.length !== total || new Set(sources.map(source => source.id)).size !== sources.length)
      throw new Error('已保存干扰源数量或编号不一致');
    return { revision: context.revision, source: context.source, updatedAt: context.updatedAt, sources } satisfies GisSavedInterferences;
  }
  async function updateLatest(automatic: boolean) {
    if (!alive || automatic && (!autoFollow.value || busy.value)) return;
    const token = begin();
    let next: GisSituationFrame | undefined;
    try {
      const service = services;
      if (!service) throw new Error('当前数据模式只提供内置受控示例');
      const loadLatestPlan = async () => {
        // CONFIRMED目录由服务按转正时间倒序；保存时间不能代表转正先后。
        const page = await service.queryPlans({
          context: 'gis', pageNum: 1, pageSize: 20, state: 'CONFIRMED', signal: token.controller.signal,
        });
        if (!token.valid()) return;
        const latest = page.items.find(plan => plan.state === 'CONFIRMED');
        if (latest && (!automatic || planSignature(latest) !== loadedPlanSignature)) next = await readPlan(latest, token);
        return latest;
      };
      // 两类来源可以并行读取，全部核对成功后才一起发布这一帧。
      const [planRead, resourceRead] = await Promise.allSettled([loadLatestPlan(), readSavedInterferences(token)]);
      if (!token.valid()) return;
      if (planRead.status === 'rejected') throw planRead.reason;
      if (resourceRead.status === 'rejected') throw resourceRead.reason;
      const latest = planRead.value, saved = resourceRead.value;
      if (next && latest) { replace(next, true); loadedPlanSignature = planSignature(latest); }
      else if (latest && loadedPlanSignature === planSignature(latest)) {
        // 目录的来源变化是当前状态提示，冻结身份和图层继续使用已核验方案。
        const current = frame.value;
        const latestNotice = planNotice(current.network, latest.state, latest.sourceChanged);
        if (latestNotice !== current.notice) frame.value = { ...current, notice: latestNotice };
      }
      if (saved) { liveInterferences.value = saved; useLiveInterferences.value = true; }
      lastCheckedAt.value = Date.now();
      notice.value = automatic ? '' : latest ? `已刷新：${latest.name} · ${latest.version}` +
        (frame.value.coverage?.result ? '' : '；该方案暂无已保存的 V6 地形覆盖。')
        : '暂无已转正方案，当前态势已保留。';
    } catch (reason) {
      if (next?.basemap && next.basemap !== frame.value.basemap) next.basemap.dispose();
      next = undefined;
      if (token.valid()) error.value = `${reasonText(reason)}。当前态势已保留。`;
    }
    finally {
      if (!token.valid() && next?.basemap && next.basemap !== frame.value.basemap) next.basemap.dispose();
      if (token.valid()) busy.value = false;
    }
  }
  const poller = createGisReadPoller(() => updateLatest(true));
  function startAutoRefresh() { if (alive && services && autoFollow.value) poller.start(); }
  function pauseFollowing() {
    autoFollow.value = false; poller.stop(); read?.abort(); serial++; busy.value = false;
  }
  async function refreshLatest() {
    autoFollow.value = !!services; startAutoRefresh();
    await Promise.all([updateLatest(false), queryPlans(1)]);
  }
  function setAutoFollow(enabled: boolean) {
    if (!enabled) { pauseFollowing(); return; }
    if (!services || !alive) return;
    autoFollow.value = true; startAutoRefresh(); void updateLatest(false);
  }
  const displayingLiveInterferences = computed(() => useLiveInterferences.value && !!liveInterferences.value);
  const interferences = computed(() => displayingLiveInterferences.value ? liveInterferences.value!.sources : frame.value.interferences);
  const interferenceSourceDetails = computed(() => displayingLiveInterferences.value
    ? `干扰源：最新已保存资源 ${liveInterferences.value!.revision} · ${liveInterferences.value!.source}；规划链路仍为原冻结计算，未随干扰源重算。`
    : `干扰源：${frame.value.example ? '受控示例' : '冻结规划资源 ' + frame.value.network.identity.resource_revision}。`);
  const interferenceSourceLabel = computed(() => displayingLiveInterferences.value
    ? '干扰源：已保存构造资源；链路结果尚未随干扰源更新重算。'
    : `干扰源：${frame.value.example ? '内置构造示例' : '方案冻结资源'}。`);
  async function queryPlans(pageNum = 1) {
    if (!services) { catalogError.value = '当前数据模式只提供内置受控示例。'; return; }
    listRead?.abort(); const controller = new AbortController(), owner = ++listSerial;
    listRead = controller; listing.value = true; catalogError.value = '';
    try {
      const result = await services.queryPlans({ context: 'gis', pageNum, pageSize: 20, signal: controller.signal });
      if (alive && owner === listSerial && !controller.signal.aborted) catalog.value = result;
    } catch (reason) {
      if (alive && owner === listSerial && !controller.signal.aborted) catalogError.value = reasonText(reason);
    } finally { if (alive && owner === listSerial) listing.value = false; }
  }
  async function showExample() {
    pauseFollowing();
    const token = begin(), next = gisExampleFrame(plain);
    let basemap: TerrainBasemap | undefined;
    try {
      basemap = await terrainLoader(next.terrain, globalThis.fetch, import.meta.env.BASE_URL, token.controller.signal);
      if (!token.valid()) { basemap.dispose(); return; }
      replace({ ...next, basemap }); useLiveInterferences.value = false; loadedPlanSignature = '';
      void loadExampleCoverageIndex();
    } catch (reason) { if (token.valid()) error.value = `${reasonText(reason)}。当前态势已保留。`; }
    finally { if (token.valid()) busy.value = false; }
  }
  function coverageFor(cache: FrozenCoverageCache | null | undefined, deviceId: string, display: FrozenCoverageOverlay['display']): FrozenCoverageOverlay | null {
    return cache?.state === 'HIT' && cache.result && cache.result.devices.some(row => row.device_id === deviceId && row.status === 'COMPLETE')
      ? { anchor: cache.anchor, result: cache.result, deviceId, display,
        ...(cache.bandwidth_selection_id && cache.bandwidth_selection_hash ? { bandwidthSelection: {
          selectionId: cache.bandwidth_selection_id, selectionHash: cache.bandwidth_selection_hash,
        } } : {}) } : null;
  }
  const coverage = computed(() => showCoverage.value
    ? coverageFor(frame.value.example ? exampleResult.value : frame.value.coverage, selectedDeviceId.value, coverageDisplay.value)
    : null);
  const comparisonCoverage = computed(() => showCoverage.value ? comparisonIds.value.flatMap((id, index) => {
    const value = coverageFor(frame.value.example ? comparisonCaches.value.get(id) : frame.value.coverage, id, 'boundary');
    return value ? [{ ...value, comparisonColor: comparisonColors[index] }] : [];
  }) : []);
  function stop() {
    clearComparisons();
    poller.stop();
    alive = false; serial++; listSerial++; read?.abort(); listRead?.abort(); indexRead?.abort(); deviceRead?.abort();
    frame.value.basemap?.dispose(); busy.value = false; listing.value = false;
  }
  return { frame, exampleModels, catalog, busy, listing, error, notice, catalogError, selectedDeviceId, coverageDisplay,
    autoFollow, canAutoFollow, lastCheckedAt, liveInterferences, interferences, displayingLiveInterferences, interferenceSourceLabel, interferenceSourceDetails,
    startAutoRefresh, setAutoFollow,
    exampleIndex, exampleCoverageBusy, exampleCoverageError, selectCoverageDevice, retryExampleCoverage,
    comparisonIds, comparisonPending, comparisonError, comparisonCoverage, addComparison, removeComparison,
    showCoverage, showLinks, coverage, initialize, openPlan, refreshLatest, queryPlans, showExample, stop };
}

export function useGisSituation() {
  const model = createGisSituation(env.mode === 'http' ? {
    queryPlans: input => previewService.querySavedPlanningPlans(input),
    plans: collaborationHttp.gisPlans,
    getCoverage: collaborationHttp.frozenCoverage.getLatestCache,
    resources: { loadResourceReadContext: input => previewService.loadResourceReadContext(input),
      queryResourceInterferences: input => previewService.queryResourceInterferences(input) },
  } : undefined, env.plainTerrain, createExampleCoverageSource(env.plainTerrain));
  onBeforeUnmount(model.stop);
  return model;
}

export const gisExampleMetadata = example;
