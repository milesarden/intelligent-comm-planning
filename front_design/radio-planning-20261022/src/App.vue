<template>
  <div :inert="auth.blocked || auth.sceneRedirecting || undefined"><RouterView :key="viewGeneration" /></div>
  <div v-if="auth.sceneRedirecting" class="scene-transition" role="status">正在切换地形场景…</div>
  <SessionAccessDialog />
</template>
<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useSessionAccess } from './composables/useSessionAccess';
import { useAuthStore } from './stores/auth';
import SessionAccessDialog from './components/SessionAccessDialog.vue';
import { env } from './config/env';
import { embeddedTerrainRedirect, embeddedTerrainSceneKey } from './config/terrain-scenes';
const auth = useAuthStore(),
  { viewGeneration } = useSessionAccess();
const route = useRoute();
// PrimeVue浮层与原生控件使用同一页面配色，嵌入页保持浅色。
watch(() => route.meta.embedded === true, embedded => {
  if (typeof document !== 'undefined') document.documentElement?.classList?.toggle('app-dark', !embedded);
}, { immediate: true, flush: 'sync' });
let checkingScene = false;
async function followEmbeddedScene(event: StorageEvent) {
  if (event.key !== embeddedTerrainSceneKey || route.meta.embedded !== true || checkingScene) return;
  if (!embeddedTerrainRedirect(window.location.href)) return;

  checkingScene = true;
  try {
    if (!(await auth.prepareSceneSwitch())) return;
    const target = embeddedTerrainRedirect(window.location.href);
    if (!target) return;
    auth.sceneRedirecting = true;
    await nextTick();
    window.location.replace(target);
  } catch {
    auth.sceneRedirecting = false;
  } finally {
    checkingScene = false;
  }
}
function restoreScenePage(event: PageTransitionEvent) {
  if (event.persisted) auth.sceneRedirecting = false;
}
if (env.unifiedTerrain) {
  onMounted(() => {
    window.addEventListener('storage', followEmbeddedScene);
    window.addEventListener('pageshow', restoreScenePage);
  });
  onBeforeUnmount(() => {
    window.removeEventListener('storage', followEmbeddedScene);
    window.removeEventListener('pageshow', restoreScenePage);
  });
}
// 冻结保留组件实例；只在明确结束会话/丢弃后重建业务视图。
</script>

<style scoped>
.scene-transition {
  position: fixed;
  z-index: 10000;
  inset: 0;
  display: grid;
  place-items: center;
  background: var(--panel, #fff);
  color: var(--text);
}
</style>
