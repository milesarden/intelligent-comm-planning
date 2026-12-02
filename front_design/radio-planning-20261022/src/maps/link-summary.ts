import type Feature from 'ol/Feature';
import { DIAGNOSIS_LINK_STYLES, planningLinkStatus, type DiagnosisLinkState } from '../config/link-status';

const origins: Record<string, string> = {
  'planned-link': '规划链路',
  'api-planned-link': '规划链路',
  'frozen-plan-link': '冻结规划链路',
  'candidate-workset-link': '候选链路',
  'interference-link': '干扰分析',
  'workbench-link': '冻结干扰分析',
};
const interferenceLevels: Record<string, { label: string; color: string }> = {
  SEVERE: { label: '严重', color: '#ee7585' },
  MODERATE: { label: '中等', color: '#edb363' },
  MINOR: { label: '轻微', color: '#82ccbb' },
};
const asText = (value: unknown) => typeof value === 'string' && value.trim() ? value : '未提供';
const measurement = (value: unknown, unit: string) =>
  typeof value === 'number' && Number.isFinite(value) ? `${value} ${unit}` : '未提供';

export function mapLinkSummary(feature: Feature, diagnosisState?: DiagnosisLinkState) {
  const kind = feature.get('kind'), origin = origins[kind], id = feature.get('objectId');
  if (!origin || typeof id !== 'string' || !id) return null;
  const link = feature.get(kind === 'candidate-workset-link' ? 'candidate' : 'link') ?? {};
  const impact = feature.get('impact');
  const candidate = kind === 'candidate-workset-link';
  const assessed = !candidate || link.assessmentState === 'REFERENCE';
  const quality = planningLinkStatus(assessed ? (link.planned_state ?? link.state ?? link.linkState) : null);
  const planned = kind === 'planned-link' || kind === 'api-planned-link' || kind === 'frozen-plan-link';
  const diagnosis = diagnosisState && DIAGNOSIS_LINK_STYLES[diagnosisState];
  const interference = impact && Object.hasOwn(interferenceLevels, impact.level) ? interferenceLevels[impact.level] : undefined;
  const backup = (link.backup ?? link.isBackup ?? link.is_backup) === true;
  const rows: { label: string; value: string; color?: string }[] = [];
  const add = (label: string, value: string, color?: string) => rows.push({ label, value, color });
  add('来源', origin + (candidate ? (assessed ? ' · 参考评估' : ' · 待评估') : ''));
  add('端点 A', asText(link.a ?? link.nodeAId ?? link.node_a_id));
  add('端点 B', asText(link.b ?? link.nodeBId ?? link.node_b_id));
  const deviceA = link.deviceA ?? link.device_a ?? link.deviceAId ?? link.device_a_id;
  const deviceB = link.deviceB ?? link.device_b ?? link.deviceBId ?? link.device_b_id;
  if (deviceA || deviceB) add('端点设备', `${asText(deviceA)} → ${asText(deviceB)}`);
  add('频点', measurement(link.frequencyKhz ?? link.frequency_khz ?? link.freqKhz ?? link.freq_khz, 'kHz'));
  add('规划状态', quality.label, planned && !diagnosis ? quality.color : undefined);
  if (backup || planned) add('链路角色', backup ? '备用链路' : '主规划链路');
  if (diagnosis) add('诊断结果', diagnosis.label, diagnosis.color);
  if (impact || kind === 'workbench-link') {
    add('受扰等级', interference?.label ?? '未提供');
    add('干扰前 SNR', measurement(impact?.snr_before_db ?? impact?.snrBeforeDb, 'dB'));
    if (kind === 'workbench-link') add('干扰后 SINR', measurement(impact?.sinr_after_db, 'dB'));
    else add('干扰后 SNR', measurement(impact?.snrAfterDb, 'dB'));
  }
  if (candidate && assessed) {
    add('路径损耗', measurement(link.pathLossDb, 'dB'));
    add('接收功率', measurement(link.rxPowerDbm, 'dBm'));
    add('链路余量', measurement(link.linkMarginDb, 'dB'));
  }
  return { id, rows, color: (diagnosis || interference || quality).color, dash: backup || candidate };
}
