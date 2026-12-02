import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Vue from 'vue';
import { createRenderer, h, nextTick, ssrContextKey, toRaw, type App, type Slots } from 'vue';
import { createPinia, disposePinia, setActivePinia } from 'pinia';
import { createRouter, createMemoryHistory, RouterView } from 'vue-router';
import PlanningApiView from '../src/views/PlanningApiView.vue';
import PlanningApiResultPanel from '../src/components/PlanningApiResultPanel.vue';
import PlanningCandidatePanel from '../src/components/PlanningCandidatePanel.vue';
import PlanningHistoryDrawer from '../src/components/PlanningHistoryDrawer.vue';
import DeploymentConstraintsSummary from '../src/components/DeploymentConstraintsSummary.vue';
import PlanningOptionsSummary from '../src/components/PlanningOptionsSummary.vue';
import PlanningSolutionsPanel from '../src/components/PlanningSolutionsPanel.vue';
import FrozenCoveragePanel from '../src/components/FrozenCoveragePanel.vue';
import FrozenCoverageBandwidthEditor from '../src/components/FrozenCoverageBandwidthEditor.vue';
import PlanningAdjustmentDrawer from '../src/components/PlanningAdjustmentDrawer.vue';
import PlanningAdjustmentPreview from '../src/components/PlanningAdjustmentPreview.vue';
import AppTable from '../src/components/AppTable.vue';
import { usePlanningApiStore } from '../src/stores/planning-api';
import { useTaskInputStore } from '../src/stores/task-input';
import { useResourceReadStore } from '../src/stores/resource-read';
import { previewService } from '../src/services';
import { usePreviewStore } from '../src/stores/preview';
import { createMockService } from '../src/services/mock';
import { planningPresets } from '../src/mocks/planning-presets';
import { savedRequest } from './helpers/tasks';
import { authorizeStore } from './helpers/auth';
import { TestStorage } from './helpers/storage';
// 仅复用模板编译，滚动状态与回顶验证仍由本地宿主负责。
import { clientTemplate } from './helpers/vue-client';

// 执行真实页面、指标与 AppTable 模板；地图和 PrimeVue 宿主用事件探针，不冒充视觉验收。
vi.mock('../src/components/MapCanvas.vue', async () => {
  const { defineComponent, h } = await import('vue');
  return { default: defineComponent({ inheritAttrs: false,
    props: ['stations', 'links', 'selectedId', 'selectedLinkId', 'highlightStationIds', 'highlightLinkIds', 'coverageDisplay', 'showCoverage', 'planningOverlay'],
    emits: ['select'], setup(props, { emit, expose }) { expose({locateResource:vi.fn()});return () => h('map-probe', { ...props, select: (id: string) => emit('select', id) }); },
  }) };
});
vi.mock('primevue/datatable', async () => {
  const { defineComponent, h } = await import('vue');
  return { default: defineComponent({ inheritAttrs: false, props: ['value', 'selection', 'expandedRows'], emits: ['update:selection', 'update:expandedRows'],
    setup(props, { emit, slots }) { return () => h('table-probe', { ...props, select: (row: unknown) => emit('update:selection', row), expand: (id: string) => emit('update:expandedRows', { [id]: true }) }, [slots.default?.(), ...(props.value as {id:string}[]).filter(row => props.expandedRows?.[row.id]).map(data => slots.expansion?.({data}))]); } }) };
});
vi.mock('primevue/column', () => ({ default: { inheritAttrs:false, props:['field','sortable'], setup:(props:any)=>()=>h('column-probe',{...props}) } }));
vi.mock('../src/components/AppDrawer.vue', async () => { const { h } = await import('vue'); return { default: { inheritAttrs: false, props: ['visible'], setup: (props: { visible: boolean }, { slots }: { slots: Slots }) => () => props.visible ? h('aside', {}, [slots.default?.(), slots.footer?.()]) : null } }; });
vi.mock('../src/components/DecisionDialog.vue', () => ({ default: { inheritAttrs: false, render: () => null } }));
vi.mock('../src/components/TaskApiPanel.vue', () => ({ default: { inheritAttrs: false, render: () => null } }));
vi.mock('../src/components/PlanExportDrawer.vue', () => ({ default: { inheritAttrs: false, render: () => null } }));
vi.mock('../src/components/PlanningApiProgressPanel.vue', () => ({ default: { inheritAttrs: false, render: () => null } }));
vi.mock('../src/components/PlanComparisonPanel.vue', () => ({ default: { inheritAttrs: false, render: () => null } }));

vi.mock('../src/components/PlanningApiVersionsPanel.vue', () => ({ default: { render: () => null } }));
vi.mock('../src/components/ResourceReadStatus.vue', () => ({ default: { render: () => null } }));
// 规划与覆盖使用本地测试服务。
vi.mock('../src/services/http', async original => {
  const actual = await original<typeof import('../src/services/http')>();
  const { bandwidthCase } = await import('./helpers/frozen-coverage');
  const frozenCoverage = { getBandwidthOptions: vi.fn(async () => bandwidthCase().options) };
  return { ...actual, collaborationHttp: { ...actual.collaborationHttp, frozenCoverage } };
});


interface HostNode {
  tag: string; tagName: string; text: string; parent: HostNode | null; children: HostNode[];
  props: Record<string, unknown>; style: Record<string, string>; value?: unknown;
  readonly options: HostNode[]; scrollTop?: number;
  addEventListener: () => void; removeEventListener: () => void; getRootNode: () => Document;
}
const node = (tag: string, text = ''): HostNode => ({ tag, tagName: tag.toUpperCase(), text, parent: null, children: [], props: {}, style: {},
  get options() { return this.children.filter(child => child.tag === 'option'); },
  addEventListener() {}, removeEventListener() {}, getRootNode: () => document });
function remove(child: HostNode) { if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1); child.parent = null; }
function insert(child: HostNode, parent: HostNode, anchor?: HostNode | null) {
  remove(child); child.parent = parent; const i = anchor ? parent.children.indexOf(anchor) : -1;
  parent.children.splice(i < 0 ? parent.children.length : i, 0, child);
}
const renderer = createRenderer<HostNode, HostNode>({
  insert, remove, createElement: tag => node(tag), createText: text => node('#text', text), createComment: text => node('#comment', text),
  setText: (el, text) => { el.text = text; }, setElementText: (el, text) => { el.text = text; el.children = []; },
  parentNode: el => el.parent, nextSibling: el => el.parent?.children[el.parent.children.indexOf(el) + 1] ?? null,
  patchProp: (el, key, _old, value) => { el.props[key] = value; },
  insertStaticContent: (text, parent, anchor) => { const el = node('#static', text); insert(el, parent, anchor); return [el, el]; },
});
function find(root: HostNode, predicate: (n: HostNode) => boolean): HostNode | undefined {
  if (predicate(root)) return root;
  for (const child of root.children) { const hit = find(child, predicate); if (hit) return hit; }
}
const all = (root: HostNode, predicate: (n: HostNode) => boolean): HostNode[] => [...(predicate(root) ? [root] : []), ...root.children.flatMap(child => all(child, predicate))];
const textOf = (root: HostNode): string => root.text.replace(/<[^>]+>/g, '') + root.children.map(textOf).join('');
async function click(root: HostNode, label: string) {
  const el = find(root, n => n.tag === 'button' && textOf(n).trim() === label);
  expect(el, label).toBeDefined(); await (el!.props.onClick as () => unknown)(); await nextTick();
}


const templates = [
  [PlanningApiView, 'src/views/PlanningApiView.vue'],
  [PlanningApiResultPanel, 'src/components/PlanningApiResultPanel.vue'],
  [AppTable, 'src/components/AppTable.vue'],
  [PlanningCandidatePanel, 'src/components/PlanningCandidatePanel.vue'],
  [PlanningHistoryDrawer, 'src/components/PlanningHistoryDrawer.vue'],
  [DeploymentConstraintsSummary, 'src/components/DeploymentConstraintsSummary.vue'],
  [PlanningOptionsSummary, 'src/components/PlanningOptionsSummary.vue'],
  [PlanningSolutionsPanel, 'src/components/PlanningSolutionsPanel.vue'],
  [FrozenCoveragePanel, 'src/components/FrozenCoveragePanel.vue'],
  [FrozenCoverageBandwidthEditor, 'src/components/FrozenCoverageBandwidthEditor.vue'],
  [PlanningAdjustmentDrawer, 'src/components/PlanningAdjustmentDrawer.vue'],
  [PlanningAdjustmentPreview, 'src/components/PlanningAdjustmentPreview.vue'],
] as const;
for (const [component, filename] of templates) await clientTemplate(component, filename, 'coverage-render.ts');
let app: App<HostNode> | undefined, pinia: ReturnType<typeof createPinia> | undefined;
let mountStage = '未开始', mountState: () => unknown = () => null;
afterEach(({ task }) => {
  if (task.result?.state === 'fail') console.error('[R4D_HOST_FAILURE]', mountStage, mountState());
  app?.unmount(); app = undefined; if (pinia) disposePinia(pinia); pinia = undefined; vi.restoreAllMocks(); vi.unstubAllGlobals();
});
const map = (root: HostNode) => find(root, row => row.tag === 'map-probe')!;
const table = (root: HostNode, id: string) => find(root, row => row.tag === 'table-probe' && (row.props.value as { id: string }[]).some(item => item.id === id))!;
async function select(root: HostNode, id: string) {
  const target = table(root, id); expect(target, id).toBeDefined();
  (target.props.select as (row: unknown) => void)((target.props.value as { id: string }[]).find(row => row.id === id)); await nextTick();
}
async function mountPlanning(presetId = 'balanced') {
  mountStage = '准备服务夹具';
  vi.stubGlobal('window', new EventTarget());
  class TestDocument extends EventTarget { hidden = false; activeElement = null; }
  vi.stubGlobal('Document', TestDocument);vi.stubGlobal('document', new TestDocument());vi.stubGlobal('ShadowRoot', class {});
  pinia = createPinia(); setActivePinia(pinia); const auth = authorizeStore();
  const storage = new TestStorage(), raw = createMockService(() => storage);let time=Date.parse('2026-10-03T00:00:00Z');vi.spyOn(Date,'now').mockImplementation(()=>time);
  for(const [name,method] of Object.entries(raw))if(typeof method==='function')vi.spyOn(previewService as any,name).mockImplementation(method);
  const preset=planningPresets.find(row=>row.id===presetId)!;
  const submitted=await raw.submitPlanning(await savedRequest(storage,{baseRevision:'initial',requestId:'submit',taskId:null,parentPlanVersionId:null,input:structuredClone(preset.input)}));time+=20000;
  const saved=await raw.savePlanVersion({baseRevision:submitted.workspace.revision,jobId:submitted.view.job.id,requestId:'save',name:'联动测试方案',note:''});
  const preview=usePreviewStore();await preview.load();const resources=useResourceReadStore();await resources.activate('planning');
  const task=useTaskInputStore();await task.initialize('planning');expect(await task.open(saved.plan.taskId,false),task.error).toBe(true);
  vi.spyOn(resources,'activate').mockResolvedValue(true);vi.spyOn(task,'initialize').mockResolvedValue();
  const planning=usePlanningApiStore();await planning.refreshJob(submitted.view.job.id);
  mountState = () => ({ taskId: task.taskId, savedTaskId: task.saved?.taskId, planId: planning.selectedPlan?.id,
    feedback: planning.feedback, queryFeedback: planning.queryFeedback, readable: task.readable, busy: planning.busy });
  let complete!: () => void, fail!: (reason: unknown) => void;
  const initialized = new Promise<void>((resolve, reject) => { complete = resolve;fail = reject; });
  // 等待页面真实恢复流程完成，不用独立轮询超时掩盖onMounted中的错误。
  const started=vi.spyOn(planning,'start').mockImplementation(() => { mountStage = '页面初始化完成';complete(); });
  const selectPlan = planning.selectPlan;
  vi.spyOn(planning, 'selectPlan').mockImplementation(async (...args) => {
    mountStage = '恢复保存方案';const selected = await selectPlan(...args);mountStage = '保存方案已读取';return selected;
  });
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/planning', component: PlanningApiView }] });
  app = renderer.createApp({ render: () => h(RouterView) }); app.use(pinia); app.use(router); app.provide(ssrContextKey, {});
  app.config.errorHandler = reason => { fail(reason);throw reason; };
  mountStage = '初始路由';await router.push({ path: '/planning', query: { taskId: task.taskId, planId: saved.plan.id } });await router.isReady();
  const root = node('root');mountStage = '页面挂载';app.mount(root);await initialized;await nextTick();
  expect(started).toHaveBeenCalled();expect(planning.selectedPlan?.id).toBe(saved.plan.id);expect(planning.step).toBe(2);
  return { root, planning, task, preview, auth, storage, raw, writes: storage.writes, jobId: submitted.view.job.id };
}

describe('规划页面实际模板联动', () => {
  // 按既有R2原生fixture模式准备页面，交互断言仍使用默认5秒预算。
  const pageIt = it.extend<{ page: Awaited<ReturnType<typeof mountPlanning>> }>({
    page: [async ({}, use) => { await use(await mountPlanning()); }, { auto: true }],
  });
  const constrainedIt = it.extend<{ page: Awaited<ReturnType<typeof mountPlanning>> }>({
    page: [async ({}, use) => { await use(await mountPlanning('constrained')); }, { auto: true }],
  });
  // 在准备钩子请求fixture；runner把test内首次解析fixture也计入默认5秒。
  beforeEach<{ page: Awaited<ReturnType<typeof mountPlanning>> }>(({ page }) => {
    mountStage = '交互断言';expect(page.planning.result).not.toBeNull();
  });
  pageIt('正式配置抽屉读取独立服务配置，产物缺失后关闭且不能借用规划配置重开', async ({ page: s }) => {
    const plan = structuredClone(toRaw(s.planning.selectedPlan!));
    app!.unmount();
    const confirmed = Vue.ref<import('../src/types/planning-api').PlanningConfirmedConfiguration | null>({ sourcePlanId: plan.id, sourcePlanVersion: plan.version, sourceSnapshotId: plan.result.snapshotId, confirmedAt: '2026-10-21T01:00:00Z', configuration: structuredClone(plan.result.configuration) });
    confirmed.value!.configuration.devices[0].txPowerDbm = 0;
    const panel = Vue.ref<InstanceType<typeof PlanningApiResultPanel>>();
    app = renderer.createApp({ render: () => h(PlanningApiResultPanel, { ref: panel, result: plan.result, ownerKey: 'confirmed-owner', active: true, historical: false, confirmedConfiguration: confirmed.value }) });
    app.use(pinia!);app.provide(ssrContextKey, {});const root = node('root');app.mount(root);
    panel.value!.openConfiguration('confirmed-owner', 'confirmed');await nextTick();
    const drawer = find(root, row => row.tag === 'aside')!;
    expect((table(drawer, 'DV-0001').props.value as Record<string,unknown>[])[0].txPowerDbm).toBe(0);
    expect(plan.result.configuration.devices[0].txPowerDbm).not.toBe(0);
    confirmed.value = null;await nextTick();expect(find(root, row => row.tag === 'aside')).toBeUndefined();
    panel.value!.openConfiguration('confirmed-owner', 'confirmed');await nextTick();expect(find(root, row => row.tag === 'aside')).toBeUndefined();
  });
  pageIt('部署数量只取当前对象，保留零值且不借用其他结果的数量', async ({ page: s }) => {
    const plan=s.planning.selectedPlan!;
    s.planning.job!.solutions=[{solutionId:'another-result',label:'另一结果',radioCount:7,result:plan.result,outcome:plan.outcome,savedPlanId:null,expired:false}];s.planning.selectedSolutionId='another-result';
    plan.radioCount=0;await nextTick();
    const summary=()=>textOf(find(s.root,row=>row.props['aria-label']==='新增部署单元数')!);
    expect(summary()).toBe('新增部署单元数：0');
    delete plan.radioCount;await nextTick();expect(summary()).toBe('新增部署单元数：未提供');
    s.planning.selectedPlan=null;await nextTick();expect(summary()).toBe('新增部署单元数：7');
    delete s.planning.job!.solutions;await nextTick();expect(summary()).toBe('新增部署单元数：未提供');
  });
  pageIt('部署页直接展示实际请求数量、缺口和证明状态，未知不借旧数量补值', async ({ page: s }) => {
    const plan = s.planning.selectedPlan!, details = plan.result.resultDetails!;
    plan.radioCount = 99;
    details.deploymentSummary = { mode: 'FIXED_COUNT', requestedCount: 5, actualCount: 3,
      requestedSolutionCount: 2, returnedSolutionCount: 1, countSatisfied: false,
      shortfallReasons: ['符合条件的候选不足'], forcedSiteIds: ['SITE-FORCED'], lowerBound: 2, provedOptimal: false };
    await nextTick();
    const summary = () => textOf(find(s.root, row => row.props['aria-label'] === '部署求解摘要')!);
    expect(summary()).toContain('新增部署单元（实际 / 请求）：3 / 5');
    expect(summary()).toContain('完整结果份数（实际 / 请求）：1 / 2');
    expect(summary()).toContain('数量条件：未满足');
    expect(summary()).toContain('数量下界：2');expect(summary()).toContain('未证明最优');
    expect(summary()).toContain('符合条件的候选不足');expect(summary()).toContain('SITE-FORCED');
    const count = () => textOf(find(s.root, row => row.props['aria-label'] === '新增部署单元数')!);
    expect(count()).toBe('新增部署单元数：3');
    Object.assign(details.deploymentSummary, { mode: 'MIN_COUNT', actualCount: 0, requestedCount: null,
      returnedSolutionCount: 0, countSatisfied: true, lowerBound: 0, provedOptimal: true, shortfallReasons: [], forcedSiteIds: [] });
    await nextTick();expect(summary()).toContain('求解模式：最少数量');
    expect(summary()).toContain('新增部署单元（实际 / 请求）：0 / 未提供');
    expect(summary()).toContain('数量条件：满足');expect(summary()).toContain('最优性证明：已证明最优');
    Object.assign(details.deploymentSummary, { actualCount: null, provedOptimal: null });await nextTick();
    expect(count()).toBe('新增部署单元数：未提供');expect(summary()).toContain('最优性证明：未提供');
    delete details.deploymentSummary;await nextTick();
    expect(summary()).toContain('新增部署单元（实际 / 请求）：未提供 / 未提供');
    expect(count()).toBe('新增部署单元数：99');expect(s.storage.writes).toBe(s.writes);
  });
  pageIt('参考方案直接显示本方案outcome原因，换方案后不残留旧原因', async ({ page: s }) => {
    const plan = s.planning.selectedPlan!;
    plan.state = 'REFERENCE';plan.outcome = { code: 3001, message: '指定部署数量未满足',
      gap: [{ objectId: 'TASK-REF', field: 'deploymentSolve.fixedCount', message: '仅找到3个合法候选' }], suggestions: ['核对筛选条件'] };
    s.planning.job!.outcome = { code: 3001, message: '另一作业原因', gap: [], suggestions: [] };
    await nextTick();
    const reason = find(s.root, row => row.props['aria-label'] === '当前方案服务结论')!;
    expect(textOf(reason)).toContain('指定部署数量未满足');expect(textOf(reason)).toContain('仅找到3个合法候选');
    expect(textOf(reason)).toContain('核对筛选条件');expect(textOf(reason)).not.toContain('另一作业原因');
    expect(textOf(reason)).not.toContain('读取方案失败');
    const next = structuredClone(toRaw(plan));next.id = 'next-plan';next.state = 'SAVED';
    next.outcome = { code: 0, message: '规划完成', gap: [], suggestions: [] };
    s.planning.selectedPlan = next;await nextTick();
    expect(find(s.root, row => row.props['aria-label'] === '当前方案服务结论')).toBeUndefined();
    expect(textOf(s.root)).not.toContain('仅找到3个合法候选');
  });
  pageIt('四项检查通过仍保留完整余量失败；全网连通率与必要通联依据单独显示', async ({ page: s }) => {
    const plan = s.planning.selectedPlan!;
    plan.result.checks.forEach(check => { check.passed = true; });
    plan.result.checks.find(check => check.id === 'connectivity')!.detail = '必要需求已生成主路由 1/1 条；算法值 1.0';
    plan.result.metrics.connectivityPercent = 98.78400000001;
    plan.result.metrics.totalRadiatedPowerW = 15623.54321;
    plan.result.metrics.survivabilityPercent = 82.02000000001;
    plan.outcome = { code: 3001, message: '规划完成，但未满足全部硬约束',
      gap: [{ objectId: 'LINK-A', field: 'MARGIN_SHORTFALL', message: '链路余量-0.1dB，小于门限6.0dB' }], suggestions: [] };
    plan.result.resultDetails!.deploymentSummary = { mode: 'FIXED_COUNT', requestedCount: 1, actualCount: 1,
      requestedSolutionCount: 1, returnedSolutionCount: 0, countSatisfied: true,
      shortfallReasons: [], forcedSiteIds: [], lowerBound: null, provedOptimal: false };
    await nextTick();
    const summary = find(s.root, row => row.tag === 'summary' && textOf(row).includes('整体结论'))!;
    expect(textOf(summary)).toContain('仍有未满足的约束');
    expect(textOf(s.root)).not.toContain('已提供的约束均通过');
    expect(textOf(s.root)).toContain('分项检查：必要通联、抗毁性、中继和频率');
    expect(textOf(s.root)).toContain('链路余量-0.1dB');
    expect(textOf(s.root)).toContain('完整结果份数（实际 / 请求）：0 / 1');
    const global = find(s.root, row => row.tag === 'article' && textOf(row).includes('全网连通率'))!;
    expect(textOf(global)).toContain('98.78%');expect(textOf(global)).not.toContain('达标');
    const power = find(s.root, row => row.tag === 'article' && textOf(row).includes('总辐射功率'))!;
    const survivability = find(s.root, row => row.tag === 'article' && textOf(row).includes('抗毁性'))!;
    expect(textOf(power)).toContain('15623.54W');
    expect(textOf(survivability)).toContain('82.02%');
    expect(global.props.class).toContain('statistic');
    const mandatory = find(s.root, row => row.props['aria-label'] === '必要通联满足率检查')!;
    expect(textOf(mandatory)).toContain('必要通联满足率 · 达标');
    expect(textOf(mandatory)).toContain('1/1 条；算法值 1.0');
    expect(plan.result.metrics.connectivityPercent).toBe(98.78400000001);
    expect(plan.result.metrics.totalRadiatedPowerW).toBe(15623.54321);
    expect(plan.result.metrics.survivabilityPercent).toBe(82.02000000001);
  });
  pageIt('未保存结果采用当前解结论；已选方案缺结论时不借另一作业补值', async ({ page: s }) => {
    const plan = s.planning.selectedPlan!;
    s.planning.job!.outcome = { code: 0, message: '另一作业已通过', gap: [], suggestions: [] };
    delete (plan as Partial<typeof plan>).outcome;
    await nextTick();
    expect(textOf(s.root)).toContain('未提供整体约束结论');
    expect(textOf(s.root)).not.toContain('整体约束检查通过');
    expect(find(s.root, row => row.props['aria-label'] === '当前方案服务结论')).toBeUndefined();
    s.planning.job!.solutions = [{ solutionId: 'current-candidate', label: '当前候选', radioCount: null,
      result: structuredClone(toRaw(plan.result)), savedPlanId: null, expired: false,
      outcome: { code: 3001, message: '当前候选余量不足', gap: [{ objectId: 'LINK-A', field: 'margin', message: '当前候选缺口' }], suggestions: [] } }];
    s.planning.selectedSolutionId = 'current-candidate';
    s.planning.selectedPlan = null;
    await nextTick();
    const reason = find(s.root, row => row.props['aria-label'] === '当前方案服务结论')!;
    expect(textOf(reason)).toContain('当前候选余量不足');
    expect(textOf(reason)).not.toContain('另一作业已通过');
    expect(textOf(s.root)).toContain('仍有未满足的约束');
  });
  pageIt('未知规划坐标和候选限制如实展示，缺少覆盖轮廓不补零', async ({ page: s }) => {
    const plan = s.planning.selectedPlan!;
    const row = plan.result.configuration.deployment[0];delete row.plannedCoordinate;
    // 同一冻结快照节点坐标也是合法回退来源；真正缺值时须同时缺少这两处。
    plan.result.nodes = plan.result.nodes.filter(node => node.id !== row.stationId);
    expect(s.preview.data!.resources.stations.find(node => node.id === row.stationId)?.coordinate).toBeDefined();
    await nextTick();const probe = table(s.root, row.stationId);
    (probe.props.expand as (id: string) => void)(row.stationId);await nextTick();
    expect(textOf(s.root)).toContain('未提供规划坐标');expect(textOf(s.root)).not.toContain('沿用输入位置');
    expect(textOf(s.root)).not.toContain('候选数据限制');
    expect(find(s.root, row => row.props['aria-label'] === '候选数据来源')).toBeUndefined();
    const sources = () => textOf(find(s.root, row => row.props['aria-label'] === '候选数据来源')!);
    plan.result.resultDetails!.candidateScreening!.dataSources = ['冻结候选表（来源待确认）', '道路：roads_taihang.geojson.gz；250m距离栅格近似，通行条件待确认'];await nextTick();
    expect(sources()).toContain('冻结候选表（来源待确认）；道路：roads_taihang.geojson.gz；250m距离栅格近似，通行条件待确认');
    plan.result.resultDetails!.candidateScreening!.dataSources = null;await nextTick();
    expect(sources()).toContain('候选数据来源：未提供');
    plan.result.resultDetails!.candidateScreening!.dataSources = [];await nextTick();
    expect(sources()).toContain('服务未列出数据来源');
    delete plan.result.resultDetails!.candidateScreening!.dataSources;await nextTick();
    expect(find(s.root, row => row.props['aria-label'] === '候选数据来源')).toBeUndefined();
    plan.result.resultDetails!.candidateScreening!.unavailableReasons = ['未提供通视资料'];await nextTick();
    expect(textOf(s.root)).toContain('候选数据限制：未提供通视资料');
    plan.result.resultDetails!.candidateScreening!.unavailableReasons = null;await nextTick();
    expect(textOf(s.root)).toContain('候选数据限制：未提供');
    plan.result.coverage.contour = null;await nextTick();
    const coverage = find(s.root, row => row.props['aria-label'] === '方案覆盖结果摘要')!;
    expect(textOf(coverage)).toContain('尚无已读取且匹配的覆盖结果');expect(textOf(s.root)).not.toContain('0 个覆盖轮廓');
    plan.result.coverage.contour = { type: 'FeatureCollection', features: [] };await nextTick();
    expect(textOf(coverage)).toContain('尚无已读取且匹配的覆盖结果');
    expect(map(s.root).props.showCoverage).toBe(false);
  });
  pageIt('结果页覆盖入口直达已保存方案的计算面板', async ({ page: s }) => {
    const before = JSON.stringify(s.planning.selectedPlan!.result);
    expect(find(s.root, row => row.tag === 'button' && textOf(row) === '覆盖与场强')).toBeUndefined();
    expect(textOf(find(s.root, row => row.props['aria-label'] === '方案覆盖结果摘要')!)).toContain('读取缓存或重新计算');
    await click(s.root, '进入覆盖计算');
    expect(s.planning.step).toBe(3);expect(s.planning.adjustmentOpen).toBe(false);
    expect(find(s.root, row => row.props['aria-label'] === '冻结规划覆盖缓存')).toBeDefined();
    expect(textOf(s.root)).toContain('接收带宽仅用于本次覆盖预测');
    expect(textOf(s.root)).toContain('计算冻结覆盖');
    expect(s.planning.adjustmentParent).toBeNull();
    expect(JSON.stringify(s.planning.selectedPlan!.result)).toBe(before);
  });
  pageIt('覆盖与干扰按钮展示无法进入的原因', async ({ page: s }) => {
    s.planning.selectedPlan!.sourceChanged = true;
    await nextTick();
    const coverage = find(s.root, row => row.tag === 'button' && textOf(row).trim() === '进入覆盖计算')!;
    expect(coverage.props.disabled).toBe(true);
    const coverageReason = find(s.root, row => row.props.id === coverage.props['aria-describedby'])!;
    expect(textOf(coverageReason)).toContain('方案来源已变化');
    s.planning.selectedPlan = null;
    await nextTick();
    const analysis = find(s.root, row => row.tag === 'button' && textOf(row).trim() === '进入干扰分析')!;
    expect(analysis.props.disabled).toBe(true);
    const analysisReason = find(s.root, row => row.props.id === analysis.props['aria-describedby'])!;
    expect(textOf(analysisReason)).toContain('请先保存并选择分析方案');
  });
  pageIt('配置查看随方案切换和失去查看权限关闭，重开读取当前冻结结果', async ({ page: s }) => {
    await click(s.root,'查看完整配置');expect(find(s.root,row=>row.tag==='aside')).toBeDefined();
    const next=structuredClone(toRaw(s.planning.selectedPlan!));next.id='configuration-next';next.version='V9';next.result.configuration.devices[0].txPowerDbm=12;
    s.planning.selectedPlan=next;await nextTick();expect(find(s.root,row=>row.tag==='aside')).toBeUndefined();
    await click(s.root,'查看完整配置');
    expect((table(find(s.root,row=>row.tag==='aside')!,'DV-0001').props.value as Record<string,unknown>[])[0].txPowerDbm).toBe(12);
    s.auth.accept({...s.auth.identity!,permissions:s.auth.identity!.permissions.filter(value=>value!=='planning.view')});await nextTick();
    expect(find(s.root,row=>row.tag==='aside')).toBeUndefined();
    const entry=find(s.root,row=>row.tag==='button'&&textOf(row).trim()==='查看完整配置')!;expect(entry.props.disabled).toBe(true);
    (entry.props.onClick as Function)();await nextTick();expect(find(s.root,row=>row.tag==='aside')).toBeUndefined();
  });
  pageIt('切换及切回页签都只将明细回顶，保留整页滚动位置', async ({ page: s }) => {
    const scroll=find(s.root,row=>row.props.class==='result-scroll')!;
    s.root.scrollTop=88;scroll.scrollTop=720;
    await click(s.root,'路由路径');expect(scroll.scrollTop).toBe(0);expect(s.root.scrollTop).toBe(88);
    scroll.scrollTop=240;await click(s.root,'频率分配');expect(scroll.scrollTop).toBe(0);
    scroll.scrollTop=32;await click(s.root,'路由路径');expect(scroll.scrollTop).toBe(0);expect(s.root.scrollTop).toBe(88);
    const candidates=all(s.root,row=>row.tag==='details'&&textOf(row).includes('候选筛选与依据'));
    expect(candidates).toHaveLength(0);await click(s.root,'部署点位');
    expect(all(s.root,row=>row.tag==='details'&&textOf(row).includes('候选筛选与依据'))[0].props.open).not.toBe(true);
  });
  pageIt('备用路由整条高亮且行选中，链路行改用双端定位，地图点击替换选择', async ({ page: s }) => {
    const before = JSON.stringify(s.preview.data);await click(s.root,'路由路径');
    await select(s.root, 'ROUTE-3');
    expect(map(s.root).props).toMatchObject({ selectedId: 'ND-0001', selectedLinkId: '', highlightLinkIds: ['LINK-B', 'LINK-C'], highlightStationIds: ['ND-0001', 'ND-0004', 'ND-0003'] });
    expect(table(s.root, 'ROUTE-3').props.selection).toMatchObject({ id: 'ROUTE-3' });
    await select(s.root, 'LINK-C');
    expect(map(s.root).props).toMatchObject({ selectedId: '', selectedLinkId: 'LINK-C', highlightStationIds: ['ND-0003', 'ND-0004'] });
    expect(table(s.root, 'ROUTE-3').props.selection).toBeNull();
    (map(s.root).props.select as (id: string) => void)('ND-0004'); await nextTick();
    expect(map(s.root).props.highlightLinkIds).toEqual([]);
    expect(table(s.root, 'LINK-C').props.selection).toBeNull();
    expect(JSON.stringify(s.preview.data)).toBe(before); expect(s.storage.writes).toBe(s.writes);
  });
  pageIt('切换页签、清除选择恢复默认范围；未读取的覆盖保持关闭且冻结结果不变', async ({ page: s }) => {
    const before = JSON.stringify(s.planning.selectedPlan!.result);
    await click(s.root,'路由路径');
    await select(s.root, 'ROUTE-3'); await click(s.root, '设备参数');
    expect((map(s.root).props.highlightStationIds as string[]).length).toBeGreaterThan(0);
    await select(s.root, 'DV-0001');
    expect(map(s.root).props.highlightLinkIds).toEqual(['LINK-A']);
    await click(s.root, '清除选择');
    expect(map(s.root).props).toMatchObject({ selectedId: '', selectedLinkId: '', highlightLinkIds: [] });
    expect(table(s.root, 'DV-0001').props.selection).toBeNull();
    await click(s.root, '部署点位');
    (map(s.root).props.select as (id: string) => void)('ND-0001'); await nextTick();
    await click(s.root, '清除选择');
    expect(map(s.root).props).toMatchObject({ coverageDisplay: 'auto', showCoverage: false, selectedId: '', selectedLinkId: '' });
    expect(JSON.stringify(s.planning.selectedPlan!.result)).toBe(before);
    expect(s.storage.writes).toBe(s.writes);
  });
  pageIt('部署定位采用保存输出坐标，不读取当前资源的新坐标', async ({ page: s }) => {
    const plan = s.planning.selectedPlan!;
    plan.result.configuration.deployment[0].plannedCoordinate = [114.8, 37.8];
    s.preview.data!.resources.stations.find(row => row.id === 'ND-0001')!.coordinate = [120, 30];
    await click(s.root, '部署点位'); await select(s.root, 'ND-0001');
    expect(map(s.root).props.selectedId).toBe('ND-0001');
    expect((map(s.root).props.planningOverlay as {nodes:{id:string;coordinate:number[]}[]}).nodes.find(row => row.id === 'ND-0001')!.coordinate).toEqual([114.8, 37.8]);
    expect(plan.result.nodes.find(row => row.id === 'ND-0001')!.coordinate).not.toEqual([114.8, 37.8]);
  });
  pageIt('频率池和分配行按明确 ID 关联；无关系和不完整关联不保留上次高亮', async ({ page: s }) => {
    const plan = s.planning.selectedPlan!, configuration = plan.result.configuration;
    plan.result.resultDetails!.frequencyAssignments = plan.result.resultDetails!.frequencyAssignments!.filter(row => row.linkId === 'LINK-A');
    const assignment = plan.result.resultDetails!.frequencyAssignments![0];
    await click(s.root, '频率分配'); await select(s.root, 'hf-full');
    expect(map(s.root).props.highlightLinkIds).toEqual(['LINK-A']);
    expect(textOf(s.root)).toContain('明确关联');
    await select(s.root, assignment.id); expect(table(s.root, 'hf-full').props.selection).toBeNull();
    expect(map(s.root).props.highlightLinkIds).toEqual(['LINK-A']);
    assignment.resourceGroupId = null; await nextTick(); await select(s.root, 'hf-full');
    expect(map(s.root).props.highlightLinkIds).toEqual([]);
    expect(textOf(s.root)).toContain('未提供明确分配关系');
    assignment.resourceGroupId = 'hf-full'; configuration.devices[0].stationId = 'missing'; await nextTick();
    await select(s.root, 'hf-full');
    expect(map(s.root).props.highlightLinkIds).toEqual([]);
    expect(textOf(s.root)).toContain('所选结果关联不完整');
  });
  pageIt('复用表格实例收到旧频率行时不串版本，失效关系清除后保留提示', async ({ page: s }) => {
    await click(s.root, '频率分配');
    const assignment = s.planning.selectedPlan!.result.resultDetails!.frequencyAssignments![0], oldTable = table(s.root, assignment.id), oldRow = (oldTable.props.value as { id: string }[]).find(row => row.id === assignment.id)!;
    await select(s.root, assignment.id);
    const copy = structuredClone(toRaw(s.planning.selectedPlan!)); copy.id = 'new-frequency-owner'; vi.mocked(previewService.getPlanningPlan).mockResolvedValue(copy);
    await s.planning.selectPlan(copy.id); await nextTick();
    // 调用新渲染表格的当前转发器，验证保护不依赖旧 handler 本身。
    (table(s.root, assignment.id).props.select as (row: unknown) => void)(oldRow); await nextTick();
    expect(map(s.root).props.highlightLinkIds).toEqual([]); expect(table(s.root, assignment.id).props.selection).toBeNull();
    await select(s.root, assignment.id); expect(map(s.root).props.highlightLinkIds).toEqual([assignment.linkId]);
    s.planning.selectedPlan!.result.resultDetails!.frequencyAssignments![0].linkId = 'missing'; await nextTick();
    expect(table(s.root, assignment.id).props.selection).toBeNull(); expect(map(s.root).props.highlightLinkIds).toEqual([]);
    expect(textOf(s.root)).toContain('关联不完整');
  });
  pageIt('参数路由明细保留零值与否值，旧版仍保留核心结果并提示缺省', async ({ page: s }) => {
    const details = s.planning.selectedPlan!.result.resultDetails!;await click(s.root,'路由路径');
    const route = details.routeQuality![0]; route.hopCount = 0; route.reliability = 0; route.isFeasible = false;
    await nextTick();
    const rows = table(s.root, route.routeId).props.value as Record<string, unknown>[];
    expect(rows.find(row => row.id === route.routeId)).toMatchObject({ hopCount: 0, reliability: '0%', isFeasible: '不可行' });
    await click(s.root, '设备参数');
    expect((table(s.root, 'DV-0001').props.value as Record<string, unknown>[])[0]).toMatchObject({ tiltDeg: '未提供', tiltEffective: '未参与' });
    delete s.planning.selectedPlan!.result.resultDetails; await nextTick();
    expect(textOf(s.root)).toContain('此结果未提供补充明细');
    expect((table(s.root, 'DV-0001').props.value as Record<string, unknown>[])[0]).toMatchObject({ tiltDeg: '未提供', tiltEffective: '未提供' });
    await click(s.root, '频率分配'); await select(s.root, 'hf-full');
    expect(map(s.root).props.highlightLinkIds).toEqual([]); expect(textOf(s.root)).toContain('未提供明确分配关系');
  });
  pageIt('第三步配置快照展示同一冻结明细及空集合，未读取当前输入补值', async ({ page: s }) => {
    const details = s.planning.selectedPlan!.result.resultDetails!;
    details.frequencyConflicts = []; details.frequencyGap = { requiredChannels: 353, availableChannels: 48, shortage: 0 }; details.conflictFree = true;
    details.routeQuality = []; s.task.draft!.demands[0].minReliability = 0.123;
    s.planning.step = 3; await nextTick(); await click(s.root, '查看完整配置');
    const drawer=find(s.root,row=>row.tag==='aside')!;
    expect((table(drawer,'DV-0001').props.value as Record<string,unknown>[])[0]).toMatchObject({tiltDeg:'未提供',tiltEffective:'未参与'});
    expect((table(drawer,'ROUTE-1').props.value as Record<string,unknown>[])[0]).toMatchObject({reliability:'未提供'});
    // 当前页在分项标签展示补充明细；配置抽屉仍读取同一冻结快照。
    await click(s.root,'频率分配');const value=textOf(s.root);
    expect(value).toContain('频率冲突记录');expect(value).toContain('没有记录');
    expect(value).toContain('所需信道：353 · 可用信道：48 · 缺口：0 · 服务结论：明确无冲突');expect(value).not.toContain('12.3%');
    const assignment=details.frequencyAssignments![0];
    expect((table(s.root,assignment.id).props.value as Record<string,unknown>[])[0]).toMatchObject({linkId:assignment.linkId,frequencyKhz:assignment.frequencyKhz});
    expect(s.storage.writes).toBe(s.writes);
  });
  pageIt('取消版本切换保留选择，实际换版即使复用快照和对象 ID 也清除', async ({ page: s }) => {
    await click(s.root,'路由路径'); await select(s.root, 'ROUTE-3');
    const copy = structuredClone(toRaw(s.planning.selectedPlan!)); copy.id = 'new-owner';
    vi.mocked(previewService.getPlanningPlan).mockResolvedValue(copy);await s.planning.openPlanAdjustment();
    s.planning.updateAdjustment({...structuredClone(toRaw(s.planning.adjustmentDraft!)),manualOverrides:[{deviceId:'DV-0001',txPowerDbm:33}]});
    const pending = s.planning.selectPlan(copy.id); await nextTick();
    expect(s.task.decision).not.toBeNull(); s.task.answer('cancel');
    expect(await pending).toBe(false); await nextTick();
    expect(table(s.root, 'ROUTE-3').props.selection).toMatchObject({ id: 'ROUTE-3' });
    s.planning.discardAdjustment(); await s.planning.selectPlan(copy.id); await nextTick();
    expect(table(s.root, 'ROUTE-3').props.selection).toBeNull();
    expect(map(s.root).props.highlightLinkIds).toEqual(['LINK-A', 'LINK-B', 'LINK-C']);
  });
  pageIt('同版本重读保留选择，权限丢失立即清除并拒绝新事件', async ({ page: s }) => {
    await click(s.root,'路由路径'); await select(s.root, 'ROUTE-3');
    const copy = structuredClone(toRaw(s.planning.selectedPlan!));
    s.planning.selectedPlan=copy; await nextTick();
    expect(table(s.root, 'ROUTE-3').props.selection).toMatchObject({ id: 'ROUTE-3' });
    s.auth.accept({ ...s.auth.identity!, permissions: s.auth.identity!.permissions.filter(p => p !== 'planning.view') }); await nextTick();
    await select(s.root, 'ROUTE-3');
    expect(table(s.root, 'ROUTE-3').props.selection).toBeNull();
    expect(map(s.root).props.highlightLinkIds).toEqual([]);
  });
  pageIt('输入地图与结果选择独立，历史快照保留节点链路回退表', async ({ page: s }) => {
    await click(s.root,'路由路径'); await select(s.root, 'ROUTE-3');
    s.planning.step = 1; await nextTick();
    (map(s.root).props.select as (id: string) => void)('ND-0004'); await nextTick();
    s.planning.step = 2; await nextTick();
    expect(map(s.root).props.selectedId).toBe('ND-0001');
    // 独立构造缺少补充明细的历史契约，不把只读参考库冒充任务方案接口。
    const reference=structuredClone(toRaw(s.planning.selectedPlan!));reference.id='historical';reference.result.checks=[];delete reference.result.resultDetails;
    vi.mocked(previewService.getPlanningPlan).mockResolvedValue(reference);
    await s.planning.selectPlan(reference.id,reference.taskId);await nextTick();
    expect(textOf(s.root)).toContain('未提供校验结论');
    await click(s.root,'路由路径');const id=s.planning.selectedPlan!.result.links[0].id;await select(s.root,id);expect(map(s.root).props.selectedLinkId).toBe(id);
    await click(s.root,'部署点位');const stationId=s.planning.selectedPlan!.result.configuration.deployment[0].stationId;await select(s.root,stationId);expect(map(s.root).props.selectedId).toBe(stationId);
    await click(s.root,'设备参数');const device=s.planning.selectedPlan!.result.configuration.devices[0];await select(s.root,device.deviceId);expect(map(s.root).props.selectedId).toBe(device.stationId);

  });
  constrainedIt('指标颜色和文字来自当前结果，参考方案的抗毁性明确未达标', async ({ page: s }) => {
    const connectivity = find(s.root, row => row.tag === 'article' && textOf(row).includes('连通率'))!;
    const survival = find(s.root, row => row.tag === 'article' && textOf(row).includes('抗毁性'))!;
    const power = find(s.root, row => row.tag === 'article' && textOf(row).includes('总辐射功率'))!;
    expect(connectivity.props.class).toContain('statistic'); expect(textOf(connectivity)).not.toContain('达标');
    expect(textOf(find(s.root, row => row.props['aria-label'] === '必要通联满足率检查')!)).toContain('达标');
    expect(survival.props.class).toContain('failed'); expect(textOf(survival)).toContain('82%'); expect(textOf(survival)).toContain('未达标');
    expect(power.props.class).toContain('objective'); expect(textOf(power)).toContain('最小化目标');expect(textOf(power)).toContain('未提供单项达标结论');
    expect(textOf(power)).not.toContain('最优');
  });
  pageIt('路由主表关闭排序，辅助指标可展开且不改变地图选择', async ({ page: s }) => {
    await click(s.root,'路由路径');
    const route=s.planning.selectedPlan!.result.configuration.routes[0], probe=table(s.root,route.id);
    const columns=all(probe,row=>row.tag==='column-probe'&&!!row.props.field);
    expect(columns.map(row=>row.props.field)).toEqual(['demandId','path','isFeasible']);
    expect(columns.every(row=>row.props.sortable===false)).toBe(true);
    const before=map(s.root).props.selectedId;
    (probe.props.expand as (id:string)=>void)(route.id); await nextTick();
    expect(textOf(s.root)).toContain('总距离 / m'); expect(textOf(s.root)).toContain('瓶颈裕度 / dB');
    expect(map(s.root).props.selectedId).toBe(before);
  });
});
