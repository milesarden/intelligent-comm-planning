import type { NetworkLink } from '../types/domain';

// 链路质量的展示口径共用；不从颜色或指标反推业务状态。
export const LINK_STATUS_STYLES = {
  EXCELLENT: { label: '优秀', color: '#21a366', width: 2.8 },
  GOOD: { label: '良好', color: '#8ed66b', width: 2.2 },
  WARNING: { label: '预警', color: '#f2cf5b', width: 3.2 },
  FAULT: { label: '故障', color: '#ef5f64', width: 6.5 },
} as const satisfies Record<NetworkLink['state'], { label: string; color: string; width: number }>;

export const UNKNOWN_LINK_STATUS = { label: '未提供', color: '#95a2b0', width: 2 };
export const DIAGNOSIS_LINK_STYLES = {
  INTERRUPTED: { label: '中断', color: '#ed4a55', width: 5 },
  DEGRADED: { label: '降级', color: '#ed982e', width: 3.6 },
} as const;
export type DiagnosisLinkState = keyof typeof DIAGNOSIS_LINK_STYLES;
export type DiagnosisLinkStates = Readonly<Partial<Record<string, DiagnosisLinkState>>>;
