<template>
  <AppDrawer
    :visible="visible"
    title="导入故障场景"
    subtitle="CSV / XLSX · 整批预检后提交，不覆盖已有场景"
    @update:visible="!$event && emit('close')"
  >
    <div class="import-form">
      <div class="plan-field">
        <span>绑定当前有效方案</span>
        <details ref="planPicker" class="plan-picker" @keydown.esc="onPlanPickerEscape">
          <summary aria-label="绑定当前有效方案" :aria-disabled="pickerDisabled"
            @click="pickerDisabled && $event.preventDefault()">
            {{ selectedPlanLabel || '请选择有效方案' }}
          </summary>
          <div class="plan-picker-body">
            <input v-model="planSearch" type="search" aria-label="筛选有效方案"
              placeholder="输入名称或编号筛选" :disabled="pickerDisabled" />
            <div class="plan-picker-options" role="group" aria-label="可选择的规划方案">
              <button v-for="row in filteredPlans" :key="row.id" type="button" class="btn small"
                :disabled="row.disabled || pickerDisabled" :aria-pressed="planId === row.id" @click="selectPlan(row.id)">
                {{ row.label }}
              </button>
              <p v-if="!filteredPlans.length" role="status">未找到匹配方案</p>
            </div>
          </div>
        </details>
      </div>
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
        >单文件最多 5 MB，最多 20 个场景，每场景最多 20 个故障对象。现象 ID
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
          ><strong>{{ [issue.scenarioName, issue.row ? '表格第 ' + issue.row + ' 行' : '', fieldLabels[issue.field] ?? issue.field].filter(Boolean).join(' · ') }}</strong>
          <span>{{ uiVisibleText(issue.message) }}</span></p
        >
        <p v-if="diagnosis.importPreview.issues.length" role="status">
          可用上方的 CSV 模板或 XLSX 模板核对格式。换选方案或修正文件后，请重新选择文件预检。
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
        >{{ uiVisibleText(diagnosis.importError) }}</p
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
import { uiVisibleText } from '../services/ui-copy';
import { useAuthStore } from '../stores/auth';
// 当前权限变化时仅禁用操作，保留表单输入。
const auth = useAuthStore();
import AppDrawer from './AppDrawer.vue';
import { useDiagnosisStore } from '../stores/diagnosis';
import { computed, ref, watch } from 'vue';
const props = defineProps<{ visible: boolean }>();
const emit = defineEmits<{ close: [] }>();
const diagnosis = useDiagnosisStore(),
  planId = ref(''), planSearch = ref(''), planPicker = ref<HTMLDetailsElement>();
const planOptions = computed(() => diagnosis.sources.plans.map(plan => {
  const disabled = 'canCreate' in plan && !plan.canCreate;
  return { id: plan.id, label: uiVisibleText(plan.name + ' · ' + plan.version + (disabled ? ' · ' + plan.unavailableReason : '')), disabled };
}));
const pickerDisabled = computed(() => !auth.can('diagnosis.scenario') || diagnosis.importing);
const selectedPlanLabel = computed(() => planOptions.value.find(row => row.id === planId.value)?.label);
const filteredPlans = computed(() => {
  const query = planSearch.value.trim().toLowerCase();
  return planOptions.value.filter(row => row.label.toLowerCase().includes(query) || row.id.toLowerCase().includes(query));
});
function closePlanPicker(restoreFocus = false) {
  if (!planPicker.value?.open) return;
  planPicker.value.open = false;
  if (restoreFocus) planPicker.value.querySelector('summary')?.focus({ preventScroll: true });
}
function onPlanPickerEscape(event: KeyboardEvent) {
  if (!planPicker.value?.open) return;
  event.preventDefault();
  event.stopPropagation();
  closePlanPicker(true);
}
function selectPlan(id: string) {
  if (pickerDisabled.value || !planOptions.value.some(row => row.id === id && !row.disabled)) return;
  planId.value = id;
  resetPreview();
  closePlanPicker(true);
  planSearch.value = '';
}
const fieldLabels: Record<string, string> = {
  object_id: '故障对象（object_id）', object_type: '对象类型（object_type）',
  fault_type: '故障类型（fault_type）', symptom_ids: '故障现象（symptom_ids）',
  interference_id: '干扰源（interference_id）', occur_time: '发生时间（occur_time）',
  scenario_name: '场景名称', scenario_key: '场景分组', description: '场景备注',
  planId: '绑定方案', faults: '故障对象列表', scenarios: '场景数量', row: '表格列', draft: '场景校验',
};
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
      planSearch.value = '';
      closePlanPicker();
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
.plan-field { display: grid; gap: 7px; }
.plan-picker summary {
  cursor: pointer;
  padding: 6px 10px;
  border: 1px solid var(--line);
  border-radius: 5px;
  color: var(--text);
}
.plan-picker summary[aria-disabled='true'] { opacity: .6; cursor: default; }
.plan-picker-body { padding: 8px 0 0; display: grid; gap: 6px; }
.plan-picker-options { display: grid; gap: 4px; max-height: 150px; overflow: auto; }
.plan-picker-options .btn { text-align: left; white-space: normal; overflow-wrap: anywhere; }
.plan-picker-options .btn[aria-pressed='true'] { border-color: var(--accent); }
.plan-picker-options p { margin: 4px 0; }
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
.import-form .error strong, .import-form .error span { display: block; }
</style>
