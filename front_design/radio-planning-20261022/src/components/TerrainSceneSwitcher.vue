<template>
  <label class="terrain-scene-switcher">
    <span>地形场景</span>
    <select :value="currentScene" :disabled="switching || auth.sceneRedirecting || auth.blocked || !!auth.busy || auth.transition" @change="selectScene">
      <option value="hills">丘陵</option>
      <option value="plain">平原</option>
    </select>
  </label>
  <p v-if="error" class="terrain-switch-error" role="alert">{{ uiVisibleText(error) }}</p>
</template>

<script setup lang="ts">
import { uiVisibleText } from '../services/ui-copy';
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { env } from '../config/env';
import { embeddedTerrainSceneKey, terrainSceneUrl, type TerrainScene } from '../config/terrain-scenes';
import { useAuthStore } from '../stores/auth';

const { syncEmbedded = false } = defineProps<{ syncEmbedded?: boolean }>();
const currentScene: TerrainScene = env.plainTerrain ? 'plain' : 'hills';
const auth = useAuthStore();
const switching = ref(false);
const error = ref('');

function restorePage(event: PageTransitionEvent) {
  if (event.persisted) auth.sceneRedirecting = false;
}
onMounted(() => window.addEventListener('pageshow', restorePage));
onBeforeUnmount(() => window.removeEventListener('pageshow', restorePage));

async function selectScene(event: Event) {
  const select = event.target as HTMLSelectElement;
  const scene = select.value;
  select.value = currentScene;
  if ((scene !== 'hills' && scene !== 'plain') || scene === currentScene || switching.value || auth.sceneRedirecting) return;
  switching.value = true;
  error.value = '';
  try {
    if (!(await auth.prepareSceneSwitch())) return;
    const target = terrainSceneUrl(window.location.href, scene);
    // 页面离开前冻结旧地形操作，避免通过旧页面提交到旧数据区。
    auth.sceneRedirecting = true;
    await nextTick();
    if (syncEmbedded) {
      const storage = window.localStorage;
      const previous = storage.getItem(embeddedTerrainSceneKey);
      storage.setItem(embeddedTerrainSceneKey, scene);
      try {
        window.location.assign(target);
      } catch (reason) {
        if (previous === null) storage.removeItem(embeddedTerrainSceneKey);
        else storage.setItem(embeddedTerrainSceneKey, previous);
        throw reason;
      }
    } else {
      window.location.assign(target);
    }
  } catch (reason) {
    auth.sceneRedirecting = false;
    error.value = reason instanceof Error ? reason.message : '暂时无法切换地形场景';
  } finally {
    switching.value = false;
  }
}
</script>

<style scoped>
.terrain-scene-switcher { display: inline-flex; align-items: center; gap: 8px; font-size: var(--font-control); }
.terrain-scene-switcher select {
  min-width: 7em;
  padding: 4px 8px;
  border: 1px solid var(--line);
  border-radius: 5px;
  background: var(--surface);
  color: inherit;
  font: inherit;
}
.terrain-switch-error { margin: 0; font-size: var(--font-control); }
</style>
