import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { createPinia, disposePinia } from 'pinia';
import { h, nextTick, ssrContextKey, type App } from 'vue';
import { routeLocationKey } from 'vue-router';
import Application from '../src/App.vue';
import TerrainSceneSwitcher from '../src/components/TerrainSceneSwitcher.vue';
import { useAuthStore } from '../src/stores/auth';
import { clientTemplate, find, node, renderer, textOf } from './helpers/vue-client';

vi.mock('../src/composables/useSessionAccess', () => ({
  useSessionAccess: () => ({ viewGeneration: 0 }),
}));
vi.mock('../src/components/SessionAccessDialog.vue', () => ({
  default: { render: () => null },
}));

const Root = { ...Application }, Switcher = { ...TerrainSceneSwitcher };
let app: App | undefined;
let pinia: ReturnType<typeof createPinia> | undefined;

beforeAll(async () => {
  await clientTemplate(Root, 'src/App.vue', 'scene-switch-app.ts');
  await clientTemplate(Switcher, 'src/components/TerrainSceneSwitcher.vue', 'scene-switch-control.ts');
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  if (pinia) disposePinia(pinia);
  pinia = undefined;
  vi.unstubAllGlobals();
});

function mount(path: string) {
  const assign = vi.fn<(target: string) => void>();
  const browser = Object.assign(new EventTarget(), {
    location: { href: 'http://127.0.0.1:18480' + path, assign },
  });
  vi.stubGlobal('window', browser);
  pinia = createPinia();
  const auth = useAuthStore(pinia);
  const root = node('root');
  app = renderer.createApp(Root);
  app.use(pinia);
  app.provide(ssrContextKey, { modules: new Set() });
  app.provide(routeLocationKey, { meta: {} } as never);
  app.component('RouterView', { render: () => h('main', [h(Switcher), h('button', '旧场景业务操作')]) });
  app.mount(root);
  const select = () => find(root, value => value.tag === 'select')!;
  const oldDocument = () => find(root, value => value.tag === 'div' && value.children.some(child => child.tag === 'main'))!;
  const switchToPlain = () => (select().props.onChange as (event: { target: { value: string } }) => Promise<void>)({ target: { value: 'plain' } });
  return { assign, auth, browser, root, select, oldDocument, switchToPlain };
}

it.each([
  ['/#/planning?taskId=old', '/scenes/plain/#/planning'],
  ['/#/embed/spectrum?tab=spectrum-config', '/scenes/plain/#/embed/spectrum?tab=spectrum-config'],
])('确认离开后冻结旧页面，保持到实际卸载，浏览器返回可继续使用 %s', async (path, target) => {
  const { assign, auth, browser, oldDocument, root, select, switchToPlain } = mount(path);
  let approve!: (value: boolean) => void;
  const leave = vi.fn(() => new Promise<boolean>(resolve => { approve = resolve; }));
  auth.registerLeave(leave, () => true);
  assign.mockImplementation(() => {
    expect(oldDocument().props.inert).toBe(true);
    expect(textOf(root)).toContain('正在切换地形场景');
  });

  const switching = switchToPlain();
  await nextTick();
  expect(oldDocument().props.inert).toBeUndefined();
  expect(select().props.disabled).toBe(true);
  expect(assign).not.toHaveBeenCalled();

  approve(true);
  await switching;
  expect(assign).toHaveBeenCalledExactlyOnceWith('http://127.0.0.1:18480' + target);
  expect(oldDocument().props.inert).toBe(true);
  await switchToPlain();
  expect(leave).toHaveBeenCalledOnce();

  browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
  await nextTick();
  expect(oldDocument().props.inert).toBeUndefined();
  expect(select().props.disabled).toBe(false);
});

it('取消离开或浏览器拒绝切换后恢复原场景操作', async () => {
  const { assign, auth, oldDocument, root, select, switchToPlain } = mount('/#/planning');
  const leave = vi.fn(async () => true).mockResolvedValueOnce(false);
  auth.registerLeave(leave, () => true);

  await switchToPlain();
  expect(assign).not.toHaveBeenCalled();
  expect(oldDocument().props.inert).toBeUndefined();
  expect(select().props.disabled).toBe(false);

  assign.mockImplementationOnce(() => { throw new Error('浏览器拒绝切换'); });
  await switchToPlain();
  expect(oldDocument().props.inert).toBeUndefined();
  expect(select().props.disabled).toBe(false);
  expect(textOf(root)).toContain('浏览器拒绝切换');
});