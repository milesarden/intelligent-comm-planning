<template>
  <AppDrawer
    :visible="store.drawerOpen"
    :close-button-props="{ disabled: store.locked }"
    :close-on-escape="!store.locked"
    :dismissable="!store.locked"
    :title="store.change ? '知识变更 · ' + store.change.id : '新建知识变更'"
    subtitle="实体与关系作为同一变更单审核；发布前不影响当前图谱。"
    @update:visible="!$event && store.closeDrawer()"
  >
    <template v-if="store.draft">
      <KnowledgeStateBadge
        :state="store.change?.state ?? 'DRAFT'"
        :stale="store.stale"
      />
      <p class="muted section-gap"
        >作者：{{ author }} · 基线：{{ uiVisibleText(store.draft.baseVersionId) }} · 修订：{{
          uiVisibleText(store.change?.revision ?? '尚未保存')
        }}</p
      >
      <p
        v-if="store.stale"
        class="notice"
        >基线已过期。保留此单供查看，请基于当前版本重新新建并送审。</p
      >
      <p
        v-if="store.error"
        ref="errorSummary"
        class="error"
        role="alert"
        tabindex="-1"
        >{{ uiVisibleText(knowledgeText(store.error)) }}</p
      >
      <ul
        v-if="store.issues.length"
        class="issues"
        ><li
          v-for="(issue, i) in store.issues"
          :key="i"
          ><button
            class="text-link"
            @click="locate(issue.objectId, issue.field)"
            >{{ uiVisibleText(issue.objectId) }} · {{ knowledgeAttributeName(issue.field) }}：{{ uiVisibleText(knowledgeText(issue.message)) }}</button
          ></li
        ></ul
      >
      <label class="section-gap"
        >变更摘要<input
          :value="knowledgeText(store.draft.summary)"
          :readonly="locked"
          maxlength="120"
          placeholder="说明本次修改目的"
          @input="!locked && (store.draft.summary = ($event.target as HTMLInputElement).value)"
      /></label>
      <p class="muted">变更摘要必填；加入已有条目后，需要实际修改知识内容才能保存。</p>
      <div
        v-if="store.canEdit"
        class="add-tools"
      >
        <button
          class="btn small"
          :disabled="store.locked"
          @click="addEntity"
          >新增实体</button
        ><button
          class="btn small"
          :disabled="store.locked"
          @click="addRelation"
          >新增关系</button
        >
        <AppSelect
          :model-value="addEntityId" :options="availableEntities"
          label="选择已有实体加入编辑" placeholder="修改已有实体…"
          :disabled="locked" in-drawer filter
          @update:model-value="editExisting('entities', $event)"
        />
        <AppSelect
          :model-value="addRelationId" :options="availableRelations"
          label="选择已有关系加入编辑" placeholder="修改已有关系…"
          :disabled="locked" in-drawer filter
          @update:model-value="editExisting('relations', $event)"
        />
      </div>
      <details
        v-for="(e, i) in store.draft.entities"
        :id="'knowledge-row-' + e.id"
        :key="e.id"
        class="edit-card"
        open
      >
        <summary>实体 {{ i + 1 }} · {{ knowledgeEntityName(e) || '待填写名称' }}</summary
        ><small>{{ e.id.startsWith('new:') ? '保存时分配实体编号' : e.id }}</small>
        <div class="form-grid section-gap">
          <label class="full"
            >名称<input
              :ref="el => rememberField(e.id, 'name', el)"
              :value="knowledgeEntityName(e)"
              :readonly="locked"
              maxlength="80"
              @input="!locked && (e.name = ($event.target as HTMLInputElement).value)"
          /></label>
          <label class="full"
            >类型 / 图谱<AppSelect
              :model-value="e.type" label="类型 / 图谱" :options="entityTypes"
              :disabled="locked || !e.id.startsWith('new:')" in-drawer filter
              @update:model-value="!locked && e.id.startsWith('new:') && changeType(e, $event)"
            /></label
          >
          <label class="full"
            >描述<textarea
              :value="knowledgeText(e.description)"
              :readonly="locked"
              maxlength="2000"
              rows="4"
              @input="!locked && (e.description = ($event.target as HTMLTextAreaElement).value)"
            />
          </label>
          <label class="full"
            >关键词（逗号分隔，最多 10 项）<input
              :value="keywordInputs.get(e) ?? e.keywords.map(knowledgeText).join(',')"
              :readonly="locked"
              @input="keywords(e, $event)"
          /></label>
          <label class="full"
            >来源说明<input
              :ref="el => rememberField(e.id, 'source', el)"
              :value="knowledgeSource(e.source)"
              :readonly="locked"
              maxlength="200"
              @input="!locked && (e.source = ($event.target as HTMLInputElement).value)"
          /></label>
          <label
            v-if="e.category === '设备知识'"
            class="full"
            >适用设备型号（可多选）<AppMultiSelect
              :model-value="e.modelIds" label="适用设备型号" :options="deviceModels"
              :disabled="locked" @update:model-value="!locked && (e.modelIds = $event)"
            /></label
          >
        </div>
        <!-- 步骤只是实体草稿字段，沿用原有未保存保护及审核锁定。 -->
        <!-- 规则文字与原变更单一起审核，不更新链路评估。 -->
        <KnowledgeNetworkRuleEditor
          :entity="e"
          :readonly="locked"
          :context="
            '变更预览 · ' +
            (store.change?.id ?? '未保存') +
            ' · 修订 ' +
            (store.change?.revision ?? 0) +
            ' · 基线 ' +
            store.draft.baseVersionId
          "
          @update:rule="e.networkRule = $event"
        />
        <KnowledgePrincipleEditor
          :entity="e"
          :readonly="locked"
          :context="
            (store.change?.state === 'PUBLISHED' ? '已发布变更' : '变更预览') +
            ' · ' +
            (store.change?.id ?? '未保存') +
            ' · 修订 ' +
            (store.change?.revision ?? 0) +
            ' · 基线 ' +
            store.draft.baseVersionId
          "
          @update:flow="e.principleFlow = $event"
        />
        <div
          v-for="(a, index) in e.attributes"
          :key="index"
          class="attribute-row"
          ><label
            >字段<input
              :value="knowledgeAttributeName(a.name)"
              :readonly="locked"
              maxlength="40"
              @input="!locked && (a.name = ($event.target as HTMLInputElement).value)" /></label
          ><label
            >内容<textarea
              :value="knowledgeAttributeValue(a.value, a.name)"
              :readonly="locked"
              maxlength="500"
              rows="2"
              @input="!locked && (a.value = ($event.target as HTMLTextAreaElement).value)"
            /></label
          ><label
            >单位<input
              :value="a.unit ?? ''"
              :readonly="locked"
              maxlength="20"
              @input="a.unit = ($event.target as HTMLInputElement).value || null" /></label
          ><button
            v-if="!locked"
            class="text-link"
            @click="e.attributes.splice(index, 1)"
            >移除此属性</button
          ></div
        >
        <div
          v-if="!locked"
          class="toolbar section-gap"
          ><button
            class="btn small"
            :disabled="e.attributes.length >= 20"
            @click="e.attributes.push({ name: '', value: '', unit: null })"
            >添加说明属性</button
          ><button
            v-if="canRemove(e.id)"
            class="text-link"
            @click="remove('entities', e.id)"
            >移除未保存行</button
          ></div
        >
      </details>
      <details
        v-for="(r, i) in store.draft.relations"
        :id="'knowledge-row-' + r.id"
        :key="r.id"
        class="edit-card"
        :data-relation-id="r.id"
        :open="activeRelationId === r.id"
        @toggle="toggleRelation(r, $event)"
      >
        <summary>关系 {{ i + 1 }} · {{ r.id.startsWith('new:') ? '待保存' : r.id }}</summary>
        <div v-if="activeRelationId === r.id" class="form-grid section-gap">
          <label class="full"
            >头实体<KnowledgeEndpointSelect
              :ref="el => rememberField(r.id, 'head', el)"
              v-model="r.head" label="关系起点实体"
              :options="endpoints"
              :disabled="locked"
            /></label
          >
          <label class="full"
            >关系类型<AppSelect
              :ref="el => rememberField(r.id, 'type', el)" :model-value="r.type"
              label="关系类型" :options="relationTypes" :disabled="locked" in-drawer filter
              @update:model-value="!locked && (r.type = $event)"
            /></label
          >
          <label class="full"
            >尾实体<KnowledgeEndpointSelect
              :ref="el => rememberField(r.id, 'tail', el)"
              v-model="r.tail" label="关系终点实体"
              :options="endpoints"
              :disabled="locked"
            /></label
          >
          <label
            >权重（可空）<input
              :ref="el => rememberField(r.id, 'weight', el)"
              :value="r.weight ?? ''"
              type="number"
              min="0"
              max="1"
              step="0.01"
              :readonly="locked"
              @input="
                r.weight = ($event.target as HTMLInputElement).validity.badInput
                  ? NaN
                  : ($event.target as HTMLInputElement).value === ''
                    ? null
                    : Number(($event.target as HTMLInputElement).value)
              "
          /></label>
          <label class="full"
            >来源说明<input
              :ref="el => rememberField(r.id, 'source', el)"
              :value="knowledgeSource(r.source)"
              :readonly="locked"
              maxlength="200"
              @input="!locked && (r.source = ($event.target as HTMLInputElement).value)"
          /></label> </div
        ><button
          v-if="activeRelationId === r.id && !locked && canRemove(r.id)"
          class="text-link section-gap"
          @click="remove('relations', r.id)"
          >移除未保存行</button
        >
      </details>
      <p
        v-if="!store.draft.entities.length && !store.draft.relations.length"
        class="empty-inline"
        >添加实体或关系，或选择已有条目修改。</p
      >
      <details class="edit-card"
        ><summary>变更前后预览 · {{ differences.length }} 项</summary
        ><div
          v-for="d in differences"
          :key="d.id"
          class="diff-row"
          ><strong>{{ d.action }} · {{ d.id.startsWith('new:') ? '本单新增' : d.id }}</strong
          ><p>变更前</p><pre>{{ describe(d.before) }}</pre
          ><p>变更后</p><pre>{{ describe(d.after) }}</pre>
        </div></details
      >
      <details
        v-if="store.change?.submissions.length"
        class="edit-card"
        ><summary>历次送审与审核</summary
        ><article
          v-for="s in store.change.submissions"
          :key="s.number"
          class="submission"
          ><strong>第 {{ s.number }} 次 · 修订 {{ uiVisibleText(s.revision) }}</strong
          ><KnowledgeStateBadge :state="s.outcome" /><p
            >{{ s.time }} ·
            {{ knowledgeText(store.actorName(s.actorId, 'submit:' + store.change.id + ':' + s.number)) }}</p
          ><p v-if="s.review"
            >{{
              knowledgeText(store.actorName(s.review!.actorId, 'review:' + store.change.id + ':' + s.number))
            }}
            · {{ knowledgeText(s.review.opinion) || '无附加意见' }} · {{ s.review.time }}</p
          ><p
            >{{ knowledgeText(s.content.summary) }}（{{ s.content.entities.length }} 项实体 /
            {{ s.content.relations.length }} 项关系）</p
          ></article
        ></details
      >
      <label
        v-if="canReview"
        class="section-gap"
        >审核意见（驳回必填）<textarea
          v-model="store.opinion"
          :disabled="store.locked"
          maxlength="500"
          rows="3"
        />
      </label>
    </template>
    <template #footer
      ><p v-if="store.locked" class="muted save-feedback" role="status">正在处理，请稍候…</p>
      <p v-if="store.change && !store.locked && !store.dirty && !store.receiptPending && !store.error" class="saved-feedback" role="status">
        {{ store.change.state === 'PENDING' ? '已提交审核，内容已保存，可直接关闭或退出账号。' : '当前内容已保存，可直接关闭。' }}
      </p><p v-if="store.receiptPending" class="muted save-feedback" role="status">
        保存已受理，但详情尚未核实。可关闭后重新读取，请勿重复提交。
      </p><p v-if="store.error" class="error save-feedback" role="status">
        操作未完成：{{ uiVisibleText(knowledgeText(store.error)) }}
        <button class="text-link" @click="showSaveError">查看问题</button>
      </p><p v-if="store.error.includes('没有可保存的知识变更') || store.error.includes('没有相对已发布基线的实际修改')" class="muted save-feedback">
        仅选择已有实体或关系不会产生新知识。请修改内容后再保存，或关闭时选择“放弃输入”。
      </p><div
        class="toolbar"
        style="flex-wrap: wrap"
      >
        <template v-if="store.canEdit"
          ><button
            class="btn"
            :disabled="store.locked"
            @click="store.saveDraft"
            >保存草稿</button
          ><button
            class="btn primary"
            :disabled="store.locked"
            @click="store.submit"
            >提交审核</button
          ></template
        >
        <button
          v-if="
            auth.can('knowledge.edit') &&
            store.change?.authorId === store.actorId &&
            store.change?.state === 'PENDING' &&
            !store.stale
          "
          class="btn"
          :disabled="store.locked"
          @click="store.withdraw"
          >撤回</button
        >
        <template v-if="canReview"
          ><button
            class="btn"
            :disabled="store.locked"
            @click="store.review(false)"
            >驳回</button
          ><button
            class="btn primary"
            :disabled="store.locked"
            @click="store.review(true)"
            >审核通过</button
          ></template
        >
        <button
          v-if="auth.can('knowledge.publish') && store.change?.state === 'APPROVED' && !store.stale"
          class="btn primary"
          :disabled="store.locked"
          @click="store.publish"
          >发布已审核内容</button
        >
        <button
          class="btn"
          :disabled="store.locked"
          @click="store.closeDrawer"
          >关闭</button
        >
      </div></template
    >
  </AppDrawer>
</template>
<script setup lang="ts">
import { uiVisibleText } from '../services/ui-copy';
import AppSelect from "./AppSelect.vue";
import AppMultiSelect from "./AppMultiSelect.vue";
// 统一生成 UUID，兼容局域网 HTTP 访问。
import { randomUuid } from '../services/random-uuid';
import { useAuthStore } from '../stores/auth';
// 当前权限变化时仅禁用操作，保留表单输入。
const auth = useAuthStore();
import { computed, nextTick, ref, watch } from 'vue';
import { useKnowledgeStore } from '../stores/knowledge';
import { knowledgeClone } from '../services/knowledge-validation';
import { knowledgeEditDifferences, knowledgeEditIndex } from '../services/knowledge-edit-preview';
import type { KnowledgeEntity, KnowledgeRelation } from '../types/knowledge';
import {
  describeKnowledge as describe,
  knowledgeAttributeName,
  knowledgeAttributeValue,
  knowledgeEntityName,
  knowledgeRelationName,
  knowledgeSource,
  knowledgeText,
  knowledgeTypeName,
} from '../services/knowledge-display';
import AppDrawer from './AppDrawer.vue';
import KnowledgeStateBadge from './KnowledgeStateBadge.vue';
import KnowledgePrincipleEditor from './KnowledgePrincipleEditor.vue';
import KnowledgeNetworkRuleEditor from './KnowledgeNetworkRuleEditor.vue';
import KnowledgeEndpointSelect from './KnowledgeEndpointSelect.vue';
import { env } from '../config/env';
import { canSelfReviewKnowledge } from '../services/knowledge-identity';
const store = useKnowledgeStore();
const errorSummary = ref<HTMLElement | null>(null);
const fieldElements = new Map<string, HTMLElement>();
// 关系摘要与草稿始终保留，只为当前一条关系挂载两套实体选项。
const activeRelationId = ref<string | null>(null);
let focusSerial = 0;
function rememberField(id: string, field: string, element: unknown) {
  const key = id + ':' + field;
  const input = ((element as { $el?: HTMLElement } | null)?.$el ?? element) as HTMLElement | null;
  if (input) fieldElements.set(key, input.querySelector?.<HTMLElement>('[role="combobox"]') ?? input);
  else fieldElements.delete(key);
}
watch(
  () => [store.draft, store.drawerOpen] as const,
  () => {
    // 包括保存分配新编号后的规范化草稿；不按数组位置猜测新条目身份。
    activeRelationId.value = null;
    focusSerial++;
    fieldElements.clear();
  },
  { flush: 'sync' },
);
watch(
  () => store.draft?.relations.map(r => r.id),
  ids => {
    if (activeRelationId.value && !ids?.includes(activeRelationId.value)) {
      activeRelationId.value = null;
      focusSerial++;
    }
  },
);
function toggleRelation(relation: KnowledgeRelation, event: Event) {
  if (!store.drawerOpen || !store.draft?.relations.includes(relation)) return;
  const open = (event.currentTarget as HTMLDetailsElement).open;
  if (open && activeRelationId.value !== relation.id) {
    activeRelationId.value = relation.id;
    focusSerial++;
  } else if (!open && activeRelationId.value === relation.id) {
    activeRelationId.value = null;
    focusSerial++;
  }
}
function showSaveError() {
  errorSummary.value?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
  errorSummary.value?.focus?.({ preventScroll: true });
}
// 保存失败不清输入；确认弹窗和写请求结束后，把错误带回长抽屉的可见位置。
watch(
  () => [store.error, store.drawerOpen, store.locked, store.decision] as const,
  async () => {
    if (!store.error || !store.drawerOpen || store.locked || store.decision) return;
    await nextTick();
    if (store.error && store.drawerOpen && !store.locked && !store.decision) showSaveError();
  },
  { flush: 'post' },
);
// 中文仅用于显示；只有用户输入事件才更新原始草稿字段。
// 保留正在输入的分隔符；草稿仍即时更新数组，新草稿不沿用旧输入文本。
const keywordInputs = ref(new Map<KnowledgeEntity, string>());
watch(
  () => store.draft,
  () => keywordInputs.value.clear(),
  { flush: 'sync' },
);
// 单人模式由服务端明确授权；普通账号仍遵守独立审核规则。
const canReview = computed(
  () =>
    auth.can('knowledge.review') &&
    (store.change?.authorId !== store.actorId ||
      auth.identity?.allowSelfReview === true ||
      (env.mode === 'mock' && canSelfReviewKnowledge(auth.identity))) &&
    store.change?.state === 'PENDING' &&
    !store.stale,
);
const addEntityId = ref(''),
  addRelationId = ref('');
// 基线名称与选项列表缓存，描述、来源等输入不重建数千个option节点。
const entityOptions = computed(() =>
  (store.base?.entities ?? []).map((e) => ({ id: e.id, label: knowledgeEntityName(e) })),
);
const relationOptions = computed(() => {
  const names = new Map(store.catalog.relationTypes.map((t) => [t.id, t.name]));
  return (store.base?.relations ?? []).map((r) => ({
    id: r.id, label: r.id + ' · ' + knowledgeRelationName(r.type, names.get(r.type)),
  }));
});
const availableEntities = computed(() => {
  const ids = new Set(store.draft?.entities.map((e) => e.id));
  return entityOptions.value.filter((e) => !ids.has(e.id));
});
const availableRelations = computed(() => {
  const ids = new Set(store.draft?.relations.map((r) => r.id));
  return relationOptions.value.filter((r) => !ids.has(r.id));
});
const entityTypes = computed(() => store.catalog.types.map(t => ({
  id: t.id, label: t.category + ' · ' + knowledgeTypeName(t.id, t.name),
})));
const relationTypes = computed(() => store.catalog.relationTypes.map(t => ({
  id: t.id, label: knowledgeRelationName(t.id, t.name),
})));
const deviceModels = computed(() => store.catalog.models.map(m => ({
  id: m.id, label: m.id + ' · ' + knowledgeAttributeValue(m.name, 'model_name'),
})));
const endpoints = computed(() => [
  ...new Map(
    [...entityOptions.value, ...(store.draft?.entities ?? []).map((e) => ({
      id: e.id, label: knowledgeEntityName(e),
    }))].map((e) => [e.id, e]),
  ).values(),
]);
const editIndex = computed(() => store.base ? knowledgeEditIndex(store.base) : null);
const differences = computed(() =>
  editIndex.value && store.draft
    ? knowledgeEditDifferences(editIndex.value, store.draft)
    : [],
);
const locked = computed(() => !store.canEdit || store.locked);
const author = computed(() =>
  store.change
    ? knowledgeText(store.actorName(store.change.authorId, 'change:' + store.change.id))
    : (auth.identity?.name ?? '未登录'),
);
function addEntity() {
  if (!store.draft || locked.value) return;
  const t = store.catalog.types[0];
  store.draft.entities.push({
    id: 'new:' + randomUuid(),
    name: '',
    category: t.category,
    type: t.id,
    description: '',
    keywords: [],
    source: '',
    attributes: [],
    modelIds: [],
  });
}
function addRelation() {
  if (!store.draft || locked.value) return;
  const id = 'new:' + randomUuid();
  store.draft.relations.push({
    id,
    head: '',
    tail: '',
    type: store.catalog.relationTypes[0].id,
    weight: null,
    source: '',
  });
  void locate(id, 'head');
}
function editExisting(kind: 'entities' | 'relations', id: string) {
  if (!store.draft || !store.base || !id || locked.value) return;
  if (kind === 'entities') {
    const e = store.base.entities.find((e) => e.id === id);
    if (e && !store.draft.entities.some((x) => x.id === id))
      store.draft.entities.push(knowledgeClone(e));
  } else {
    const r = store.base.relations.find((r) => r.id === id);
    if (r && !store.draft.relations.some((x) => x.id === id))
      store.draft.relations.push(knowledgeClone(r));
    if (r) void locate(id, 'head');
  }
  addEntityId.value = '';
  addRelationId.value = '';
}
function changeType(e: KnowledgeEntity, value: string) {
  const t = store.catalog.types.find((t) => t.id === value);
  if (t) {
    e.type = t.id;
    e.category = t.category;
    if (t.category !== '设备知识') e.modelIds = [];
  }
}
function keywords(e: KnowledgeEntity, event: Event) {
  const value = (event.target as HTMLInputElement).value;
  keywordInputs.value.set(e, value);
  e.keywords = value
    .split(/[，,;]/)
    .map((s) => s.trim())
    .filter(Boolean);
}
function canRemove(id: string) {
  return ![...(store.baseline?.entities ?? []), ...(store.baseline?.relations ?? [])].some(
    (x) => x.id === id,
  );
}
function remove(kind: 'entities' | 'relations', id: string) {
  if (store.draft && canRemove(id) && !locked.value) {
    if (kind === 'entities') store.draft.entities = store.draft.entities.filter((e) => e.id !== id);
    else store.draft.relations = store.draft.relations.filter((r) => r.id !== id);
  }
}
async function locate(id: string, field?: string) {
  const draft = store.draft, serial = ++focusSerial;
  if (!draft || !store.drawerOpen) return;
  const relation = draft.relations.some(r => r.id === id);
  if (relation) activeRelationId.value = id;
  // 等待懒挂载的原字段完成 ref 注册，再定位；连续定位只执行最后一次。
  await nextTick();
  if (serial !== focusSerial || draft !== store.draft || !store.drawerOpen
    || (relation && activeRelationId.value !== id)) return;
  const row = document.getElementById?.('knowledge-row-' + id);
  if (row?.tagName === 'DETAILS') (row as HTMLDetailsElement).open = true;
  row?.scrollIntoView?.({ block: 'center', behavior: 'auto' });
  const targetField = relation && (!field || field === 'endpoints') ? 'head' : field;
  const input = targetField ? fieldElements.get(id + ':' + targetField) : undefined;
  input?.focus?.({ preventScroll: true });
}
</script>
<style scoped>
.add-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 9px;
  margin: 18px 0;
}
.save-feedback {
  margin: 0 0 8px;
  overflow-wrap: anywhere;
}
.saved-feedback {
  margin: 0 0 8px;
  color: #78d5c2;
}
.add-tools select {
  width: 100%;
}
.edit-card {
  margin-top: 15px;
  padding: 13px;
  background: #0e1a2c;
  border: 1px solid #2a3c54;
  border-radius: 7px;
}
.edit-card summary {
  cursor: pointer;
  color: #c6e3f6;
  font-weight: 600;
  margin-bottom: 10px;
}
.edit-card small {
  overflow-wrap: anywhere;
}
.attribute-row {
  display: grid;
  gap: 8px;
  padding: 10px;
  margin-top: 10px;
  border-left: 2px solid #365b7d;
}
.diff-row,
.submission {
  border-top: 1px solid #293c53;
  padding: 12px 0;
}
.diff-row p,
.submission p {
  margin: 8px 0;
  font-size: var(--font-control);
}
.diff-row pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: 12px/1.7 inherit;
  background: #101f33;
  padding: 10px;
}
.error {
  color: #ffb1b1;
  margin: 12px 0;
}
.issues {
  padding-left: 15px;
}
.issues li {
  margin: 8px 0;
}
</style>
