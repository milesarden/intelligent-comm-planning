<template>
  <AppDrawer
    :visible="visible"
    title="故障场景配置"
    :subtitle="network.name"
    @update:visible="!$event && emit('close')"
  >
    <fieldset
      class="scenario-form"
      :disabled="!auth.can('diagnosis.scenario')"
    >
      <label
        >场景名称<input
          v-model="local.name"
          maxlength="80"
      /></label>
      <label
        >备注<textarea
          v-model="local.description"
          maxlength="500"
          rows="2"
        />
      </label>
      <details class="batch"
        ><summary>批量配置已勾选对象（{{ selectedKeys.length }}）</summary>
        <!-- 只替换类型选择外观，批量应用仍走原整体验证。 -->
        <DiagnosisFaultTypePicker
          v-model="batchType"
          label="批量故障类型"
          :disabled="!auth.can('diagnosis.scenario')"
        />
        <label
          v-for="symptom in batchOptions"
          :key="symptom.id"
          class="check"
          ><input
            v-model="batchSymptoms"
            type="checkbox"
            :value="symptom.id"
          />{{ symptom.label }}</label
        >
        <button
          class="btn small"
          :disabled="!selectedKeys.length"
          @click="applyBatch"
          >校验并批量应用</button
        >
      </details>
      <fieldset
        v-for="(fault, index) in local.faults"
        :key="index"
      >
        <legend
          ><input
            v-model="selectedKeys"
            type="checkbox"
            :value="key(fault)"
          />
          故障 {{ index + 1 }}</legend
        >
        <label :for="`diagnosis-fault-object-${index}`">故障对象</label>
        <Select
          :input-id="`diagnosis-fault-object-${index}`"
          :model-value="key(fault)"
          :options="choicesFor(fault)"
          option-label="label"
          option-value="key"
          filter
          filter-placeholder="搜索设备、站点或链路编号"
          empty-filter-message="未找到匹配对象"
          @update:model-value="(value: string) => chooseObject(index, value)"
        />
        <DiagnosisFaultTypePicker
          :model-value="fault.faultType"
          :label="'故障 ' + (index + 1) + ' 类型'"
          :allowed-types="allowedFaultTypes[fault.objectType]"
          :disabled="!auth.can('diagnosis.scenario')"
          @update:model-value="
            (value) => {
              if (fault.faultType !== value) fault.symptomIds = [];
              fault.faultType = value;
              if (value !== 'EMI') fault.interferenceId = null;
            }
          "
        />
        <details open
          ><summary>现象（{{ fault.symptomIds.length }}）</summary
          ><p v-if="!fault.symptomIds.length" class="evidence-warning" role="status"
            >尚未选择故障现象。上方类型只是注入假设；请按观察勾选现象，否则无法据此识别根因。</p
          ><label
            v-for="symptom in symptomsFor(fault)"
            :key="symptom.id"
            class="check"
            ><input
              v-model="fault.symptomIds"
              type="checkbox"
              :value="symptom.id"
            />{{ symptom.label }}</label
          ><p v-if="historicalSymptoms(fault).length" class="evidence-warning">历史已选现象可保留或取消。</p>
          <label v-for="item in historicalSymptoms(fault)" :key="item.id" class="check">
            <input type="checkbox" checked @change="fault.symptomIds = fault.symptomIds.filter(id => id !== item.id)" />
            {{ item.label }}（{{ item.id }}）
          </label></details
        >
        <label
          >发生时间（可空，需带时区）<input
            :value="fault.occurTime ?? ''"
            placeholder="2026-10-03T09:00:00+08:00"
            @input="fault.occurTime = ($event.target as HTMLInputElement).value || null"
        /></label>
        <!-- 干扰源只作为已保存场景引用，不代替观察现象或诊断证据。 -->
        <p
          v-if="fault.faultType === 'EMI'"
          class="muted"
          >可引用当前诊断目录中的干扰源；指定干扰源不会自动补充故障现象或确定根因。</p
        >
        <label v-if="fault.faultType === 'EMI'"
          >干扰源<select v-model="fault.interferenceId"
            ><option :value="null">未指定</option
            ><option
              v-for="id in interferenceIds"
              :key="id"
              >{{ id }}</option
            ></select
          ></label
        >
        <button
          class="text-link"
          @click="remove(index)"
          >移除此标记</button
        >
      </fieldset>
      <button
        class="btn"
        :disabled="local.faults.length >= 20"
        @click="add"
        >添加故障对象</button
      >
      <p
        v-for="(issue, index) in errors"
        :key="index"
        class="error"
        >{{ issue.row ? '第 ' + issue.row + ' 条 · ' : '' }}{{ issue.field }}：{{
          uiVisibleText(issue.message)
        }}</p
      >
    </fieldset>
    <template #footer
      ><button
        class="btn"
        @click="emit('close')"
        >关闭</button
      ><button
        class="btn primary"
        :disabled="!auth.can('diagnosis.scenario') || validating"
        @click="apply"
        >{{ validating ? '校验中' : '应用到场景草稿' }}</button
      ></template
    >
  </AppDrawer>
</template>
<script setup lang="ts">
import { uiVisibleText } from '../services/ui-copy';
import { useAuthStore } from '../stores/auth';
// 当前权限变化时仅禁用操作，保留表单输入。
const auth = useAuthStore();
import { computed, ref, watch } from 'vue';
import AppDrawer from './AppDrawer.vue';
import Select from 'primevue/select';
import DiagnosisFaultTypePicker from './DiagnosisFaultTypePicker.vue';
import type { PlanVersion } from '../types/domain';
import type { DiagnosisDraft, DiagnosisIssue, DiagnosisSymptom, FaultInput, FaultType } from '../types/diagnosis';
import { previewService } from '../services';
import { useDiagnosisStore } from '../stores/diagnosis';
const props = defineProps<{
  visible: boolean;
  draft: DiagnosisDraft;
  network: PlanVersion;
  symptoms: DiagnosisSymptom[];
  interferenceIds: string[];
  selected: { objectType: FaultInput['objectType']; objectId: string }[];
}>();
const emit = defineEmits<{ close: []; apply: [draft: DiagnosisDraft]; dirty: [value: boolean] }>();
const diagnosis = useDiagnosisStore();
const local = ref<DiagnosisDraft>(JSON.parse(JSON.stringify(props.draft)));
const selectedKeys = ref<string[]>([]),
  errors = ref<DiagnosisIssue[]>([]),
  validating = ref(false);
const batchType = ref<FaultType>('HW_FAILURE'),
  batchSymptoms = ref<string[]>([]);
const key = (f: Pick<FaultInput, 'objectType' | 'objectId'>) => `${f.objectType}:${f.objectId}`;
const appliesTo = (symptom: DiagnosisSymptom, type: FaultInput['objectType']) =>
  symptom.objectTypes?.includes(type) ?? true;
const symptomsFor = (fault: FaultInput) => props.symptoms.filter(symptom => appliesTo(symptom, fault.objectType));
const historicalSymptoms = (fault: FaultInput) => {
  const available = new Set(symptomsFor(fault).map(row => row.id));
  return fault.symptomIds.filter(id => !available.has(id))
    .map(id => ({ id, label: props.symptoms.find(row => row.id === id)?.label ?? '现象名称未提供' }));
};
const batchOptions = computed(() => {
  const types = new Set(local.value.faults.filter(fault => selectedKeys.value.includes(key(fault))).map(fault => fault.objectType));
  return types.size ? props.symptoms.filter(symptom => [...types].every(type => appliesTo(symptom, type))) : [];
});
watch(batchOptions, rows => {
  const candidates = new Set(rows.map(row => row.id));
  const next = batchSymptoms.value.filter(id => candidates.has(id));
  if (next.length !== batchSymptoms.value.length) batchSymptoms.value = next;
});
const objects = computed(() => [
  ...props.network.inputSnapshot.devices.map((d) => ({
    key: `DEVICE:${d.id}`,
    label: `设备 · ${d.id} / ${d.stationId}`,
  })),
  ...props.network.links.map((l) => ({
    key: `LINK:${l.id}`,
    label: `链路 · ${l.id} / ${l.a} → ${l.b}`,
  })),
]);
// 与诊断服务 ALLOWED_OBJECTS 一致；保留旧场景中的节点记录。
const allowedFaultTypes: Record<FaultInput['objectType'], FaultType[]> = {
  DEVICE: ['HW_FAILURE', 'SW_CONFIG'],
  LINK: ['LINK_DOWN', 'EMI'],
  NODE: ['HW_FAILURE', 'SW_CONFIG', 'EMI'],
};
const choicesFor = (fault: FaultInput) => {
  if (objects.value.some(object => object.key === key(fault))) return objects.value;
  const station = props.network.inputSnapshot.stations.find(node => node.id === fault.objectId);
  return [{ key: key(fault), label: fault.objectType === 'NODE' && station
    ? `历史节点 · ${station.name} (${station.id})` : `${key(fault)} · 不在当前网络` }, ...objects.value];
};
watch(
  () => props.visible,
  (visible) => {
    if (!visible) return;
    local.value = JSON.parse(JSON.stringify(props.draft));
    errors.value = [];
    selectedKeys.value = props.selected.map(key);
    for (const target of props.selected)
      if (!local.value.faults.some((f) => key(f) === key(target)))
        local.value.faults.push({
          ...target,
          faultType: target.objectType === 'LINK' ? 'LINK_DOWN' : 'HW_FAILURE',
          symptomIds: [],
          occurTime: null,
          interferenceId: null,
        });
  },
  { immediate: true },
);
watch(local, () => emit('dirty', JSON.stringify(local.value) !== JSON.stringify(props.draft)), {
  deep: true,
});
function chooseObject(index: number, value: string) {
  const f = local.value.faults[index];
  if (!value || value === key(f) || !objects.value.some(object => object.key === value)) return;
  const endOfType = value.indexOf(':');
  f.objectType = value.slice(0, endOfType) as FaultInput['objectType'];
  f.objectId = value.slice(endOfType + 1);
  if (!allowedFaultTypes[f.objectType].includes(f.faultType)) f.faultType = allowedFaultTypes[f.objectType][0];
  f.symptomIds = [];
  if (f.faultType !== 'EMI') f.interferenceId = null;
}
function add() {
  const unused = objects.value.find((o) => !local.value.faults.some((f) => key(f) === o.key));
  if (!unused) return;
  const [objectType, objectId] = unused.key.split(':');
  local.value.faults.push({
    objectType: objectType as FaultInput['objectType'],
    objectId,
    faultType: objectType === 'LINK' ? 'LINK_DOWN' : 'HW_FAILURE',
    symptomIds: [],
    occurTime: null,
    interferenceId: null,
  });
}
async function remove(index: number) {
  if (
    (await diagnosis.ask({
      title: '移除故障标记',
      message: '应用后可通过场景撤销恢复本次修改。',
      saveLabel: '移除标记',
    })) === 'save'
  )
    local.value.faults.splice(index, 1);
}
async function applyBatch() {
  if (!auth.can('diagnosis.scenario')) return;
  const session = auth.generation;
  const candidate: DiagnosisDraft = JSON.parse(JSON.stringify(local.value));
  for (const f of candidate.faults)
    if (selectedKeys.value.includes(key(f))) {
      f.faultType = batchType.value;
      const available = new Set(batchOptions.value.map(row => row.id));
      f.symptomIds = batchSymptoms.value.filter(id => available.has(id));
      if (f.faultType !== 'EMI') f.interferenceId = null;
    }
  try {
    errors.value = await previewService.validateDiagnosisScenario(candidate);
    if (!errors.value.length && session === auth.generation && auth.can('diagnosis.scenario'))
      local.value = candidate;
  } catch (e) {
    errors.value = [{ field: 'batch', message: e instanceof Error ? e.message : '校验失败' }];
  }
}
async function apply() {
  if (!auth.can('diagnosis.scenario')) return;
  const session = auth.generation;
  validating.value = true;
  try {
    errors.value = await previewService.validateDiagnosisScenario(local.value);
    if (!errors.value.length && session === auth.generation && auth.can('diagnosis.scenario'))
      emit('apply', JSON.parse(JSON.stringify(local.value)));
  } catch (e) {
    errors.value = [{ field: 'scenario', message: e instanceof Error ? e.message : '校验失败' }];
  } finally {
    validating.value = false;
  }
}
</script>
<style scoped>
.scenario-form {
  display: grid;
  gap: 16px;
}
.evidence-warning {
  color: #f0c374;
  font-size: var(--font-control);
  line-height: 1.7;
  margin: 8px 0;
}
.scenario-form label {
  display: grid;
  gap: 7px;
  color: #adc0d8;
  font-size: var(--font-control);
}
input,
select,
textarea {
  width: 100%;
  padding: 9px;
  background: #0d1a2d;
  color: #d5e6f7;
  border: 1px solid #34516f;
  border-radius: 4px;
}
input[type='checkbox'] {
  width: auto;
}
.scenario-form .check {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 8px 0;
}
fieldset {
  border: 1px solid #34516f;
  display: grid;
  gap: 12px;
  padding: 12px;
  border-radius: 5px;
}
legend,
summary {
  color: #7fc6eb;
  font-size: var(--font-body);
  cursor: pointer;
}
.batch {
  background: #162c46;
  padding: 12px;
}
.error {
  color: #ffb1b9;
  font-size: var(--font-control);
}
</style>
