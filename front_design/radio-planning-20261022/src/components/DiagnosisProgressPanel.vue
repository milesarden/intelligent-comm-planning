<template>
  <section class="progress-panel"
    ><div class="title"
      ><strong>{{
        cancelAwaitingRefresh
          ? '取消已完成，状态待刷新'
          : `${labels[view.state]} · ${view.progress}%`
      }}</strong
      ><button
        v-if="!cancelAwaitingRefresh && ['PENDING', 'RUNNING'].includes(view.state)"
        class="btn small"
        :disabled="!auth.can('diagnosis.execute') || busy"
        :aria-busy="busy"
        @click="$emit('cancel')"
        >{{ busy ? '取消处理中…' : '取消任务' }}</button
      ></div
    ><progress
      :value="view.progress"
      max="100"
    /><div class="phases"
      ><span
        v-for="phase in view.phases"
        :key="phase.name"
        :class="phase.state"
        >{{ phase.name }}</span
      ></div
    ><!-- 保留上次进度供核对，不把旧运行状态当作取消后的最新状态。 -->
    <p
      v-if="cancelAwaitingRefresh"
      class="historical"
      >当前进度为上次读取值，请重试查询以刷新状态。</p
    ><p
      v-if="queryError"
      class="error"
      >{{ uiVisibleText(queryError) }}
      <button
        class="text-link"
        :disabled="busy"
        @click="$emit('retry')"
        >重试查询</button
      ></p
    ><p
      v-if="view.error"
      class="error"
      >{{ uiVisibleText(view.error) }}</p
    ><p
      v-if="view.source.state !== 'CURRENT'"
      class="historical"
      >{{ uiVisibleText(view.source.reasons.join('；')) }}。任务继续使用冻结快照。</p
    ></section
  >
</template>
<script setup lang="ts">
import { uiVisibleText } from '../services/ui-copy';
import { useAuthStore } from '../stores/auth';
// 当前权限变化时仅禁用操作，保留表单输入。
const auth = useAuthStore();
import type { DiagnosisRunView } from '../types/diagnosis';
defineProps<{
  view: Pick<DiagnosisRunView, 'state' | 'progress' | 'phases' | 'error' | 'source'>;
  queryError: string;
  busy: boolean;
  cancelAwaitingRefresh?: boolean;
}>();
defineEmits<{ cancel: []; retry: [] }>();
const labels = {
  PENDING: '排队中',
  RUNNING: '运行中',
  SUCCESS: '已完成',
  FAILED: '执行失败',
  CANCELLED: '已取消',
};
</script>
<style scoped>
.progress-panel {
  padding: 14px;
  background: #14263d;
  border: 1px solid #315170;
  border-radius: 6px;
}
.title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: var(--font-body);
}
progress {
  width: 100%;
  height: 7px;
  accent-color: #50b8e9;
  margin: 13px 0;
}
.phases {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
  font-size: var(--font-secondary);
  color: #71869f;
}
.phases .done {
  color: #6dd4ad;
}
.phases .running {
  color: #91d5ff;
}
.error {
  color: #ffafb9;
  font-size: var(--font-control);
}
.historical {
  color: #eac486;
  font-size: var(--font-control);
  line-height: 1.7;
}

section { padding-block: 5px; }
section h3, section p { margin-block: 4px; }
</style>
