import type {
  CoverageInterferenceView, DefaultInterference, DefaultInterferenceDevice, FrozenCoverageCache, FrozenCoverageFeature, FrozenCoverageOverlay,
} from '../types/frozen-coverage';

// 冻结覆盖默认计入方案冻结干扰源；本模块只把已核验的受扰格结果套到基准格面上，不在浏览器重新计算。
export const coverageViewLabels: Record<CoverageInterferenceView, string> = {
  effective: '干扰后有效覆盖',
  difference: '受扰损失对比',
  baseline: '基准覆盖（未计入干扰）',
};

export function interferenceLabel(interference: DefaultInterference): string {
  const names = interference.sources.map(row => row.name || row.interference_id);
  return names.length ? `方案冻结干扰源 ${names.length} 个` : '方案冻结干扰源（无生效项）';
}

export function interferenceDevice(interference: DefaultInterference | undefined, deviceId: string): DefaultInterferenceDevice | undefined {
  return interference?.devices.find(row => row.device_id === deviceId);
}

// 受扰结果可用于显示：已计算（含无相关干扰源）的设备；超预算/失败的设备只显示基准并说明原因。
export function interferenceUsable(interference: DefaultInterference | undefined, deviceId: string): boolean {
  const device = interferenceDevice(interference, deviceId);
  return !!device && (device.status === 'AFFECTED' || device.status === 'UNAFFECTED');
}

function strengthClass(margin: number): 'STRONG' | 'MEDIUM' | 'WEAK' {
  return margin >= 20 ? 'STRONG' : margin >= 10 ? 'MEDIUM' : 'WEAK';
}

function splitDevice(base: FrozenCoverageOverlay, device: DefaultInterferenceDevice) {
  const source = base.result.devices.find(row => row.device_id === base.deviceId);
  if (!source) return null;
  const before: FrozenCoverageFeature[] = [], loss: FrozenCoverageFeature[] = [];
  const computations = source.computations.map(part => {
    before.push(...part.geojson.features);
    const entry = device.computations.find(row => row.freq_khz === part.freq_khz);
    if (!entry || !entry.cells.length) return part;
    const lookup = new Map(entry.cells.map(([x, y, margin, lost]) => [`${x},${y}`, { margin, lost }]));
    const features = part.geojson.features.flatMap(feature => {
      const cell = lookup.get(`${feature.properties.gx},${feature.properties.gy}`);
      if (!cell) return [feature];
      if (cell.lost) { loss.push(feature); return []; }
      return [{ ...feature, properties: { ...feature.properties, margin_db: cell.margin, strength_class: strengthClass(cell.margin) } }];
    });
    return { ...part, geojson: { ...part.geojson, features } };
  });
  return { source, computations, before, loss };
}

/** 按所选视图生成地图叠加：有效覆盖去掉压制格并按受扰余量着色；损失对比另带基准边界与压制格。 */
export function applyCoverageView(base: FrozenCoverageOverlay | null, interference: DefaultInterference | undefined,
  view: CoverageInterferenceView): FrozenCoverageOverlay | null {
  if (!base || view === 'baseline' || !interference || !interferenceUsable(interference, base.deviceId)) return base;
  const split = splitDevice(base, interferenceDevice(interference, base.deviceId)!);
  if (!split) return base;
  return {
    ...base,
    result: { ...base.result, devices: [{ ...split.source, computations: split.computations }] },
    interference: { label: interferenceLabel(interference), compare: view === 'difference', before: split.before, loss: split.loss },
  };
}

/** 叠加的其他设备边界：非基准视图时显示其受扰后的有效覆盖边界。 */
export function applyComparisonView(overlay: FrozenCoverageOverlay, interference: DefaultInterference | undefined,
  view: CoverageInterferenceView): FrozenCoverageOverlay {
  if (view === 'baseline' || !interference || !interferenceUsable(interference, overlay.deviceId)) return overlay;
  const split = splitDevice(overlay, interferenceDevice(interference, overlay.deviceId)!);
  return split ? { ...overlay, result: { ...overlay.result, devices: [{ ...split.source, computations: split.computations }] } } : overlay;
}

export interface CoverageInterferenceSummary {
  state: DefaultInterference['state'] | 'NOT_PROVIDED';
  note: string;
  sources: string[];
  device?: DefaultInterferenceDevice;
  usable: boolean;
}

/** 当前缓存与设备的受扰状态说明；旧缓存或历史引擎结果明确提示需要重新计算。 */
export function coverageInterferenceSummary(cache: FrozenCoverageCache | null | undefined, deviceId: string): CoverageInterferenceSummary | null {
  if (!cache?.result || cache.state !== 'HIT') return null;
  const interference = cache.interference;
  if (!interference) {
    return cache.anchor.engine_version === 'V01-6'
      ? { state: 'NOT_PROVIDED', note: '此覆盖结果未包含干扰影响，请在网络规划重新计算冻结覆盖。', sources: [], usable: false }
      : { state: 'NOT_PROVIDED', note: '历史覆盖版本不包含干扰影响。', sources: [], usable: false };
  }
  const sources = interference.sources.map(row => row.name || row.interference_id);
  const device = interferenceDevice(interference, deviceId);
  if (interference.state === 'MISSING' || interference.state === 'FAILED') {
    return { state: interference.state, note: interference.reason, sources, usable: false };
  }
  if (!device) return { state: interference.state, note: '所选设备没有受扰覆盖结果。', sources, usable: false };
  const note = device.status === 'UNAFFECTED'
    ? (interference.state === 'NO_SOURCES' ? interference.reason : '该设备频段内没有相关干扰源，受扰后覆盖与基准相同。')
    : device.status === 'AFFECTED' ? '' : device.reason;
  return { state: interference.state, note, sources, device, usable: interferenceUsable(interference, deviceId) };
}
