<template>
  <section class="result-panel"
    ><template v-if="current"
      ><div class="result-heading"
        ><div class="result-heading-top"
          ><small
            >融合结论 ·
            {{ result.fusionMode === 'TWO_WAY_DEGRADED' ? '两路降级' : '三路融合' }}</small
          ><slot name="heading-actions"
        /></div>
        <select
          v-if="result.conclusions.length > 1"
          v-model="index"
          aria-label="选择诊断结论"
          ><option
            v-for="(conclusion, i) in result.conclusions"
            :key="i"
            :value="i"
            >{{ conclusion.label }}</option
          ></select
        >
        <!-- 故障类型与置信度同行展示，保留进度条并减少头部占高。 -->
        <div class="result-conclusion"
          ><h2>{{ diagnosisFaultLabel(current.faultType) }}</h2
          ><strong class="confidence">{{ confidenceText(current.confidence) }}</strong></div
        ><progress
          :value="current.confidence"
          max="1"
        /><p>{{ current.rootCause }}</p
        ><p v-if="current.fault && !current.fault.symptomIds.length" class="manual" role="status"
          >该记录未填写故障现象，只有注入类型，不能据此识别根因。请复制为新场景，在“配置故障与现象”中补充观察后重新诊断；原记录保留。</p
        ><p class="muted">{{ uiText(result.disabledReason) }}</p
        ><p
          v-if="current.needManualReview"
          class="manual"
          >证据不足或存在歧义 · 需要人工研判</p
        ></div
      >
      <div
        class="branch-summary"
        aria-label="三路推理摘要"
        ><div
          v-for="branch in branches"
          :key="branch.source"
          class="branch-row"
        >
          <strong>{{ branch.label }}</strong
          ><span :title="[branch.conclusion, uiVisibleText(branch.reason)].filter(Boolean).join('。 ')">{{ branch.conclusion }}</span
          ><b>{{ branch.confidence }}</b>
          <small>权重 {{ branch.weight }} · 贡献 {{ branch.contribution }}</small
          >
        </div></div
      >
      <div class="tabs"
        ><button
          v-for="item in [
            { id: 'evidence', label: '依据' },
            { id: 'root', label: '根因' },
            { id: 'impact', label: '影响' },
            { id: 'suggestions', label: '建议' },
          ]"
          :key="item.id"
          :class="{ active: tab === item.id }"
          @click="tab = item.id"
          >{{ item.label }}</button
        ></div
      >
      <div class="result-body">
        <p class="scope-note">{{
          tab === 'evidence' || tab === 'root'
            ? '当前选中结论的依据与根因'
            : '全场景结果 · 不随结论选择而裁剪'
        }}</p>
        <p
          v-if="legacy"
          class="muted"
          >历史资料含缺项，以下仅展示原记录已有内容。</p
        >
        <template v-if="tab === 'evidence'"
          ><details
            v-for="branch in current.branches"
            :key="branch.source"
            open
            ><summary
              >{{ diagnosisLabel(branch.source) }} ·
              {{ confidenceText(branch.confidence) }}</summary
            ><p
              v-if="branch.disabledReason"
              class="muted"
              >{{ uiText(branch.disabledReason) }}</p
            ><dl class="evidence-grid" v-if="branch.evidence.length">
              <template v-for="(evidence, i) in branch.evidence" :key="i">
                <dt>{{ uiEvidence(evidence).label }}</dt><dd class="evidence-value">{{ uiEvidence(evidence).value }}</dd>
              </template>
            </dl>
            </details
          ><details
            v-if="result.notes.length"
            open
            ><summary>补充证据与来源说明</summary
            ><p
              v-for="(note, i) in result.notes"
              :key="i"
              >{{ uiText(note) }}</p
            ></details
          ><h4 v-if="current.candidates.length">候选结论</h4
          ><p
            v-for="candidate in [...current.candidates].sort((a, b) => b.confidence - a.confidence)"
            :key="candidate.faultType"
            >{{ diagnosisLabel(candidate.faultType) }}
            <b>{{ confidenceText(candidate.confidence) }}</b></p
          ></template
        >
        <template v-else-if="tab === 'root'"
          ><DiagnosisRootCausePanel
            :conclusion="current"
            :symptoms="symptoms"
          /><button
            v-if="current.fault"
            class="btn small"
            @click="$emit('locate', current.fault.objectType, current.fault.objectId)"
            >定位故障对象 {{ uiVisibleText(current.fault.objectId) }}</button
          ></template
        >
        <template v-else-if="tab === 'impact'"
          ><p
            v-if="!impactReady"
            class="muted"
            >影响分析尚未完成，暂不展示影响结果。</p
          ><template v-else
            ><dl v-if="result.summary" class="impact-metrics">
              <div><dt>受影响节点 / 链路</dt><dd>{{ result.summary.affectedNodeCount }} / {{ result.summary.affectedLinkCount }}</dd></div>
              <div><dt>直接 / 间接</dt><dd>{{ result.summary.directCount }} / {{ result.summary.indirectCount }}</dd></div>
              <div><dt>中断 / 降级节点</dt><dd>{{ reportValue(result.summary.interruptedNodeCount) }} / {{ reportValue(result.summary.degradedNodeCount) }}</dd></div>
              <div><dt>带宽损失</dt><dd>{{ result.summary.totalBandwidthLossKbps }} kbps</dd></div>
              <div><dt>受影响必要通联需求</dt><dd>{{ result.summary.affectedDemandIds.join('、') || '无' }}</dd></div>
            </dl
            ><p
              v-else
              class="muted"
              >历史资料未提供结构化统计。</p
            ><h4>故障传播路径 · 全场景</h4
            ><p
              v-if="result.propagationPaths === undefined"
              class="muted"
              >该记录未提供传播路径，不从备份路由推断。</p
            ><p v-else-if="!result.propagationPaths.length">服务返回无传播路径。</p
            ><article
              v-for="path in result.propagationPaths ?? []"
              :key="path.id"
              class="propagation-path"
              ><strong>{{ diagnosisLabel(path.level) }} · {{ path.faultKey }}</strong
              ><p>{{ uiVisibleText(path.reason) }}</p
              ><ol
                ><li
                  v-for="(step, i) in path.steps"
                  :key="i"
                  ><button
                    class="text-link"
                    @click="$emit('locate', step.objectType, step.objectId)"
                    >{{ diagnosisLabel(step.objectType) }} {{ uiVisibleText(step.objectId) }}</button
                  ><small>{{ uiVisibleText(step.reason) }}</small></li
                ></ol
              ></article
            ><h4>节点清单</h4
            ><button
              v-for="node in result.nodes"
              :key="node.nodeId"
              class="impact-row"
              @click="$emit('locate', 'NODE', node.nodeId)"
              ><strong>{{ node.nodeId }}</strong
              ><span
                >{{ diagnosisLabel(node.affectType) }} · {{ diagnosisLabel(node.level) }} ·
                {{ diagnosisLabel(node.state) }}</span
              ><small>{{ uiVisibleText(node.reason) }}</small
              ><small v-if="node.detourRoute.length"
                >备份：{{ node.detourRoute.join(' → ') }}</small
              ></button
            ><h4>链路清单</h4
            ><button
              v-for="link in result.links"
              :key="link.linkId"
              class="impact-row"
              @click="$emit('locate', 'LINK', link.linkId)"
              ><strong>{{ link.linkId }}</strong
              ><span>{{ diagnosisLabel(link.level) }} · {{ diagnosisLabel(link.state) }}</span
              ><small>{{
                link.isBackbone === true
                  ? '主干链路'
                  : link.isBackbone === false
                    ? '非主干链路'
                    : '主干属性未提供'
              }}</small
              ><small
                >{{ uiVisibleText(link.reason) }} · {{ reportValue(link.bandwidthLossKbps) }} kbps</small
              ></button
            ><div class="buttons"
              ><button
                class="btn small"
                :disabled="!auth.can('diagnosis.export') || !reportReady || exporting"
                @click="$emit('exportImpact', 'xlsx')"
                >影响清单 XLSX</button
              ><button
                class="btn small"
                :disabled="!auth.can('diagnosis.export') || !reportReady || exporting"
                @click="$emit('exportImpact', 'png')"
                >示意图 PNG</button
              ></div
            ><!-- 影响下载独立反馈，报告抽屉关闭时也能恢复失败操作。 -->
            <p
              v-if="impactExporting"
              class="muted"
              role="status"
              >正在生成影响文件…</p
            >
            <p
              v-if="exportError"
              class="export-error"
              role="alert"
              >影响文件导出失败：{{ uiVisibleText(exportError) }}。可再次点击上方下载按钮重试。</p
            ></template
          ></template
        >
        <template v-else
          ><p
            v-if="!reportReady"
            class="muted"
            >建议将在完整诊断流程结束后提供。</p
          ><details
            v-for="(suggestion, suggestionIndex) in reportReady ? suggestions : []"
            :key="suggestionIndex"
            open
            ><summary>{{ suggestion.priority }}. {{ suggestion.action }}</summary
            ><p><b>适用条件：</b>{{ suggestion.applicability }}</p
            ><ol
              ><li
                v-for="(step, i) in suggestion.steps"
                :key="i"
                >{{ step }}</li
              ></ol
            ><dl class="evidence-grid">
              <dt>备件</dt><dd>{{ suggestion.spares.join('、') || '未提供' }}</dd>
              <dt>工具</dt><dd>{{ suggestion.tools.join('、') || '未提供' }}</dd>
              <dt>预计耗时</dt><dd>{{ reportValue(suggestion.estimatedTimeMin) }} 分钟</dd>
              <dt>图谱依据</dt><dd>{{ suggestion.tripleIds.join('、') || '未提供' }}</dd>
            </dl>
            <div v-if="suggestion.similarCases.length" class="case-table">
              <table><thead><tr><th>案例</th><th>相似度</th><th>修复耗时</th><th>处置方案</th></tr></thead>
                <tbody><tr v-for="item in suggestion.similarCases" :key="item.id">
                  <td>{{ item.id }}</td><td>{{ confidenceText(item.similarity) }}</td>
                  <td>{{ caseRepairTimeText(item.repairTimeMin) }}</td><td>{{ item.solution }}</td>
                </tr></tbody>
              </table>
            </div>
            </details
          ></template
        > </div
      ><button
        v-if="reportReady && auth.can('diagnosis.export')"
        class="btn primary report"
        :disabled="exporting"
        @click="$emit('download', 'pdf')"
        >{{ exporting ? '正在生成文件…' : '导出 PDF 报告' }}</button
      ><button
        class="btn primary report"
        :disabled="!reportReady"
        @click="$emit('report')"
        >{{ legacy ? '预览历史诊断报告' : '预览与下载完整报告' }}</button
      ><p v-if="reportExportError" class="error" role="alert">{{ uiVisibleText(reportExportError) }}</p
      ></template
    ></section
  >
</template>
<script setup lang="ts">
import { uiVisibleText, uiEvidence, uiText } from '../services/ui-copy';
import { useAuthStore } from '../stores/auth';
// 当前权限变化时仅禁用操作，保留表单输入。
const auth = useAuthStore();
import { computed, ref, watch } from 'vue';
import type { DiagnosisResult } from '../types/diagnosis';
import {
  confidenceText,
  diagnosisLabel,
  diagnosisFaultLabel,
  reportValue,
  orderedDiagnosisSuggestions,
  caseRepairTimeText,
} from '../reports/diagnosis-report';
import DiagnosisRootCausePanel from './DiagnosisRootCausePanel.vue';
import { diagnosisBranchSummary, type DiagnosisSymptomLabel } from '../services/diagnosis-display';
const props = withDefaults(
  defineProps<{
    result: DiagnosisResult;
    impactReady: boolean;
    reportReady: boolean;
    exporting: boolean;
    impactExporting?: boolean;
    exportError?: string;
    reportExportError?: string;
    symptoms?: DiagnosisSymptomLabel[];
    contextKey?: string;
    legacy?: boolean;
  }>(),
  { symptoms: () => [], contextKey: '', legacy: false, impactExporting: false, exportError: '', reportExportError: '' },
);
defineEmits<{
  locate: [type: 'NODE' | 'DEVICE' | 'LINK', id: string];
  report: [];
  download: [format: 'pdf'];
  exportImpact: [format: 'xlsx' | 'png'];
}>();
const index = ref(0),
  tab = ref('evidence');
// 结果或记录切换只复位结论索引，不改变诊断任务与原页签。
watch([() => props.result, () => props.contextKey], () => {
  index.value = 0;
});
// 显示排序使用副本，避免修改冻结报告及持久化顺序。
const suggestions = computed(() => orderedDiagnosisSuggestions(props.result.suggestions));
const current = computed(
  () => props.result.conclusions[index.value] ?? props.result.conclusions[0],
);
const branches = computed(() => (current.value ? diagnosisBranchSummary(current.value) : []));
// 影响统计及主干属性直接展示服务返回值，0、false 与缺失分别处理。
</script>
<style scoped>
.evidence-value { white-space: pre-wrap; overflow-wrap: anywhere; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 320px; overflow: auto; }
.result-panel {
  background: #111f34;
  border: 1px solid #2b425f;
  border-radius: 6px;
  min-width: 0;
  overflow: hidden;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
}
.result-heading {
  padding: 14px 16px;
  flex-shrink: 0;
}
.result-heading-top,
.result-conclusion {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.result-conclusion {
  margin-top: 8px;
}
.result-heading small {
  color: #86a5c5;
}
h2 {
  font-size: 19px;
  margin: 0;
}
.confidence {
  font:
    24px Bahnschrift,
    sans-serif;
  flex-shrink: 0;
  color: #83d4f2;
}
progress {
  display: block;
  width: 100%;
  height: 6px;
  accent-color: #65c2e6;
  margin: 8px 0;
}
p,
li {
  font-size: var(--font-control);
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.muted {
  color: #859eb9;
}
.export-error {
  color: #ffafb9;
}
.manual {
  padding: 8px;
  color: #ffda94;
  background: #57422566;
}
.tabs {
  display: flex;
  border-block: 1px solid #2b425f;
}
.tabs button {
  flex: 1;
  padding: 11px;
  background: transparent;
  border: 0;
  color: #94b0cc;
}
.tabs .active {
  color: #99d6ff;
  background: #1a3552;
}
.result-body {
  padding: 16px;
  min-height: 120px;
  flex: 1;
  overflow: auto;
}
details {
  padding: 12px 0;
  border-bottom: 1px solid #2c425b;
}
summary {
  color: #abd6f5;
  font-size: var(--font-control);
  cursor: pointer;
}
.impact-row {
  display: grid;
  gap: 7px;
  text-align: left;
  width: 100%;
  background: #162a43;
  color: #bcd5ec;
  border: 1px solid #294663;
  padding: 11px;
  margin-bottom: 8px;
  border-radius: 4px;
}
.impact-row span,
.impact-row small {
  font-size: var(--font-secondary);
}
.buttons {
  display: flex;
  gap: 7px;
  flex-wrap: wrap;
  margin-top: 12px;
}
.report {
  margin: 15px;
  width: calc(100% - 30px);
  flex-shrink: 0;
}
select {
  background: #11253f;
  border: 1px solid #355577;
  color: #cee7fc;
  padding: 6px;
  width: 100%;
  margin-top: 8px;
}
.branch-summary {
  padding: 0 12px 12px;
  display: grid;
  gap: 8px;
  flex-shrink: 0;
}
.branch-row {
  display: grid;
  grid-template-columns: 55px minmax(0, 1fr) 55px;
  gap: 5px 8px;
  padding: 8px;
  background: #14283f;
  border: 1px solid #2b425f;
  font-size: var(--font-secondary);
  overflow-wrap: anywhere;
}
.branch-row strong {
  color: #94cdec;
}
.branch-row span {
  color: #bfd3e6;
  line-height: 1.7;
}
.branch-row b {
  color: #b6d9ed;
  font-weight: normal;
}
.branch-row small {
  color: #95aec5;
  line-height: 1.6;
  grid-column: 2/-1;
}
.branch-row p {
  grid-column: 1/-1;
  margin: 0;
  color: #b8a7ca;
  font-size: var(--font-secondary);
}
.tabs {
  flex-shrink: 0;
}
.scope-note {
  margin-top: 0;
  color: #aad3e8;
}
.propagation-path {
  border: 1px solid #31556b;
  padding: 10px;
  margin-bottom: 10px;
}
.propagation-path li {
  margin-bottom: 8px;
}
.propagation-path small {
  display: block;
  color: #9eb9cf;
}

.branch-summary { gap: 3px; padding-bottom: 6px; }
.branch-row { grid-template-columns: 67px minmax(0, 1fr) auto; gap: 1px 6px; padding: 4px 6px; align-items: baseline; }
.branch-row strong { white-space: nowrap; }
.branch-row > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.branch-row small { grid-column: 2 / -1; font-size: var(--font-secondary); }
.result-body, .result-body :is(td, th, .impact-row) { font-size: var(--font-control, 14px); }
.result-body details { padding-block: 7px; }
.evidence-grid { display: grid; grid-template-columns: minmax(75px, .75fr) minmax(0, 1.6fr); margin: 6px 0; }
.evidence-grid > * { padding: 4px 5px; margin: 0; border-bottom: 1px solid var(--line); overflow-wrap: anywhere; }
.evidence-grid dt { font-weight: 600; }
.impact-metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(107px, 1fr)); gap: 4px 8px; }
.impact-metrics dd { margin: 1px 0 0; font-weight: 600; }
.impact-row { grid-template-columns: minmax(75px, auto) minmax(0, 1fr); gap: 3px 8px; padding: 6px 8px; margin-bottom: 4px; }
.impact-row:nth-of-type(odd) { background: color-mix(in srgb, var(--panel-bg, #162a43) 85%, var(--line)); }
.impact-row small { font-size: var(--font-secondary, 13px); }
.propagation-path small { display: inline; margin-left: 5px; }
.case-table { overflow-x: auto; }
.case-table table { border-collapse: collapse; width: 100%; }
.case-table :is(th, td) { border-bottom: 1px solid var(--line); text-align: left; padding: 4px; }

</style>
