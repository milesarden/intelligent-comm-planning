<template>
  <AppDrawer
    :visible="visible"
    title="导入故障场景"
    subtitle="CSV / XLSX · 整批预检后提交，不覆盖已有场景"
    @update:visible="!$event && emit('close')"
  >
    <div class="import-form">
      <label
        >绑定当前有效方案<select
          v-model="planId"
          @change="resetPreview"
          :disabled="
            !auth.can('diagnosis.scenario') || diagnosis.importing
          "
          ><option value="" disabled>请选择有效方案</option
          ><option
            v-for="plan in diagnosis.sources.plans"
            :key="plan.id"
            :value="plan.id"
            :disabled="'canCreate' in plan && !plan.canCreate"
            >{{ plan.name }} · {{ plan.id
            }}{{
              'canCreate' in plan && !plan.canCreate ? ' · ' + plan.unavailableReason : ''
            }}</option
          ></select
        ></label
      >
      <p v-if="!usablePlan" role="status">请选择与故障场景文件配套的有效方案。故障对象按该方案保存的网络校验。</p>
      <div class="buttons"
        ><button
          class="btn small"
          :disabled="!auth.can('diagnosis.scenario') || !usablePlan"
          @click="diagnosis.template('csv', planId)"
          >CSV 模板</button
        ><button
          class="btn small"
          :disabled="!auth.can('diagnosis.scenario') || !usablePlan"
          @click="diagnosis.template('xlsx', planId)"
          >XLSX 模板</button
        ></div
      >
      <p
        >单文件最多 5 MiB，最多 20 个场景，每场景最多 20 个故障对象。现象 ID
        使用分号分隔；时间填写带时区的 ISO 文本。</p
      >
      <input
        type="file"
        accept=".csv,.xlsx"
        :disabled="
          !auth.can('diagnosis.scenario') || !usablePlan || diagnosis.importing || diagnosis.busy
        "
        @change="choose"
      />
      <p v-if="diagnosis.importing">正在读取与预检…</p>
      <template v-if="diagnosis.importPreview"
        ><h3>{{ diagnosis.importPreview.fileName }}</h3
        ><div
          v-for="(draft, index) in diagnosis.importPreview.drafts"
          :key="index"
          class="preview"
          ><strong>{{ draft.name }}</strong
          ><span v-if="diagnosis.demoEnabled"
            >{{ draft.faults.length }} 个对象 ·
            {{
              diagnosis.importPreview.matches[index] ? '示例结果可用' : '可保存，暂无对应示例结果'
            }}</span
          ><span v-else>{{ draft.faults.length }} 个故障对象</span></div
        >
        <p
          v-for="(issue, index) in diagnosis.importPreview.issues"
          :key="index"
          class="error"
          >{{ issue.row ? '第 ' + issue.row + ' 行 · ' : '' }}{{ issue.field }}：{{
            issue.message
          }}</p
        >
        <p v-if="diagnosis.importPreview.issues.length" role="status">
          请核对所选方案及 CSV 中的对象编号。换选方案或修正文件后，请重新选择文件预检。
        </p>
        <p
          v-else
          class="success"
          >预检通过，点击“整批导入”保存。</p
        >
      </template>
      <p
        v-if="diagnosis.importError"
        class="error"
        >{{ diagnosis.importError }}</p
      >
    </div>
    <template #footer
      ><button
        class="btn"
        @click="emit('close')"
        >关闭</button
      ><button
        class="btn primary"
        :disabled="
          !auth.can('diagnosis.scenario') ||
          !diagnosis.importPreview ||
          !!diagnosis.importPreview.issues.length ||
          diagnosis.locked
        "
        @click="commit"
        >整批导入</button
      ></template
    >
  </AppDrawer>
</template>
<script setup lang="ts">
import { useAuthStore } from '../stores/auth';
// 当前权限变化时仅禁用操作，保留表单输入。
const auth = useAuthStore();
import AppDrawer from './AppDrawer.vue';
import { useDiagnosisStore } from '../stores/diagnosis';
import { computed, ref, watch } from 'vue';
const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ close: [] }>();
const diagnosis = useDiagnosisStore(),
  planId = ref('');
// 模板与文件预检使用同一个明确选中的网络。
const usablePlan = computed(() =>
  diagnosis.sources.plans.some(
    (plan) => plan.id === planId.value && (!('canCreate' in plan) || plan.canCreate),
  ),
);
watch(
  () => props.visible,
  (visible) => {
    if (visible) {
      resetPreview();
      planId.value = '';
    }
  },
);
function resetPreview() {
  diagnosis.importPreview = null;
  diagnosis.importError = '';
}
async function choose(event: Event) {
  const input = event.target as HTMLInputElement,
    file = input.files?.[0];
  if (!file || !planId.value) return;
  // 预览已单独保存文件身份；释放原生选择值，失败后可重选同一文件重试。
  try {
    await diagnosis.previewImport(file, planId.value);
  } finally {
    input.value = '';
  }
}
async function commit() {
  if (await diagnosis.commitImport()) emit('close');
}
</script>
<style scoped>
.import-form {
  display: grid;
  gap: 16px;
  color: #aec4dc;
  font-size: var(--font-body);
  line-height: 1.8;
}
label {
  display: grid;
  gap: 7px;
}
select {
  padding: 10px;
  color: #d9eafa;
  background: #102137;
  border: 1px solid #34516f;
  width: 100%;
}
.buttons {
  display: flex;
  gap: 9px;
}
.preview {
  padding: 12px;
  background: #152a44;
  display: grid;
  gap: 7px;
}
.preview span {
  font-size: var(--font-control);
}
.error {
  color: #ffabb8;
}
.success {
  color: #7ed4ba;
}
</style>
