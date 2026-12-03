import { describe, expect, it } from 'vitest';
import { readFrozenCoverageCache } from '../src/services/frozen-coverage-decode';
import { applyComparisonView, applyCoverageView, coverageInterferenceSummary } from '../src/services/coverage-interference';
import type { DefaultInterference, FrozenCoverageCache, FrozenCoverageOverlay } from '../src/types/frozen-coverage';
import { coverageV5Case } from './helpers/frozen-coverage';

// 构造协议数据：一台 VUHF 设备三个基准达标格（gx 0..2），不作为实测或真实 DEM 证据。
function v6Case() {
  const f = coverageV5Case(), device = f.result.devices[0]!, part = device.computations[0]!;
  f.query.engineVersion = 'V01-6'; f.anchor.engine_version = 'V01-6'; f.result.provenance.engine_version = 'V01-6';
  f.result.provenance.field_strength!.hf_geometry = 'P368_P533_LOCAL_TERRAIN_GRID';
  part.freq_khz = 30000;
  const offset = 20 * Math.log10(part.freq_khz / 1000) + 77.21;
  part.geojson.features.forEach((feature, index) => {
    const p = feature.properties;
    p.freq_khz = part.freq_khz; p.field_strength_dbuvm = p.rx_power_dbm! + offset; p.required_field_dbuvm = -100 + offset;
    p.terrain_loss_db = 2; p.propagation_mode = 'P1812'; p.gx = index; p.gy = 0;
  });
  return f;
}
function interference(overrides: Partial<DefaultInterference> = {}): DefaultInterference {
  return { state: 'COMPLETE', reason: '', version: 'INTERFERENCE-DEFAULT-1',
    sources: [{ interference_id: 'IF-1', name: '演示干扰源' }],
    devices: [{ device_id: 'D1', status: 'AFFECTED', reason: '', computations: [{
      freq_khz: 30000, before_area_km2: 3, after_area_km2: 2, suppressed_area_km2: 1, coverage_retention_pct: 100 * 2 / 3,
      dominant_interference_id: 'IF-1', dominant_interference_name: '演示干扰源',
      cells: [[0, 0, 4, false], [1, 0, -3, true], [2, 0, 21.5, false]] }] }], ...overrides };
}
function withInterference(value: DefaultInterference) {
  const f = v6Case();
  const cache = { ...f.cache, interference: value } as FrozenCoverageCache;
  return { f, cache };
}
function overlay(cache: FrozenCoverageCache): FrozenCoverageOverlay {
  return { anchor: cache.anchor, result: cache.result!, deviceId: 'D1', display: 'field' };
}

describe('冻结覆盖默认计入方案冻结干扰源', () => {
  it('解码受扰结果，并拒绝与基准不一致的设备、频率、格或状态', () => {
    const { f, cache } = withInterference(interference());
    expect(readFrozenCoverageCache(cache, f.query, f.parameters)).toEqual(cache);
    const bad: [string, (value: DefaultInterference) => void][] = [
      ['未知设备', value => { value.devices[0]!.device_id = 'D9'; }],
      ['未知频率', value => { value.devices[0]!.computations[0]!.freq_khz = 31000; }],
      ['非基准格', value => { value.devices[0]!.computations[0]!.cells.push([9, 9, 1, false]); }],
      ['面积不守恒', value => { value.devices[0]!.computations[0]!.suppressed_area_km2 = 2; }],
      ['PARTIAL 无超限设备', value => { value.state = 'PARTIAL'; }],
      ['AFFECTED 无格', value => { value.devices[0]!.computations[0]!.cells = []; }],
      ['多余字段', value => { (value as unknown as Record<string, unknown>).extra = 1; }],
    ];
    for (const [, change] of bad) {
      const value = interference(); change(value);
      const next = withInterference(value);
      expect(() => readFrozenCoverageCache(next.cache, next.f.query, next.f.parameters)).toThrow();
    }
    const miss = { ...v6Case().cache, state: 'MISS', result: null, interference: interference() };
    expect(() => readFrozenCoverageCache(miss, v6Case().query, v6Case().parameters)).toThrow();
  });

  it('三种覆盖视图：有效覆盖去掉压制格并按受扰余量着色，损失对比带基准与压制格', () => {
    const { cache } = withInterference(interference());
    const base = overlay(cache);
    expect(applyCoverageView(base, cache.interference, 'baseline')).toBe(base);
    const effective = applyCoverageView(base, cache.interference, 'effective')!;
    const features = effective.result.devices[0]!.computations[0]!.geojson.features;
    expect(features.map(row => row.properties.gx)).toEqual([0, 2]);
    expect(features.map(row => [row.properties.margin_db, row.properties.strength_class])).toEqual([[4, 'WEAK'], [21.5, 'STRONG']]);
    expect(effective.interference).toMatchObject({ compare: false, label: '方案冻结干扰源 1 个' });
    expect(effective.interference!.loss.map(row => row.properties.gx)).toEqual([1]);
    const difference = applyCoverageView(base, cache.interference, 'difference')!;
    expect(difference.interference!.compare).toBe(true);
    expect(difference.interference!.before).toHaveLength(3);
    // 叠加边界只换成受扰后的有效格，不带损失图层。
    const comparison = applyComparisonView({ ...base, comparisonColor: '#fff' }, cache.interference, 'effective');
    expect(comparison.interference).toBeUndefined();
    expect(comparison.result.devices[0]!.computations[0]!.geojson.features).toHaveLength(2);
    expect(applyComparisonView(base, cache.interference, 'baseline')).toBe(base);
  });

  it('无相关干扰源沿用基准；超预算设备只显示基准并说明原因', () => {
    const unaffected = interference({ devices: [{ device_id: 'D1', status: 'UNAFFECTED', reason: '', computations: [{
      freq_khz: 30000, before_area_km2: 3, after_area_km2: 3, suppressed_area_km2: 0, coverage_retention_pct: 100,
      dominant_interference_id: null, dominant_interference_name: null, cells: [] }] }] });
    const first = withInterference(unaffected);
    expect(readFrozenCoverageCache(first.cache, first.f.query, first.f.parameters)).toEqual(first.cache);
    const view = applyCoverageView(overlay(first.cache), first.cache.interference, 'effective')!;
    expect(view.result.devices[0]!.computations[0]!.geojson.features).toHaveLength(3);
    expect(view.interference!.loss).toEqual([]);
    expect(coverageInterferenceSummary(first.cache, 'D1')).toMatchObject({ usable: true, note: '该设备频段内没有相关干扰源，受扰后覆盖与基准相同。' });

    const limited = interference({ state: 'PARTIAL', devices: [{ device_id: 'D1', status: 'LIMIT', reason: '超过本次受扰覆盖时间预算，保留基准覆盖', computations: [] }] });
    const second = withInterference(limited);
    expect(readFrozenCoverageCache(second.cache, second.f.query, second.f.parameters)).toEqual(second.cache);
    const base = overlay(second.cache);
    expect(applyCoverageView(base, second.cache.interference, 'effective')).toBe(base);
    expect(coverageInterferenceSummary(second.cache, 'D1')).toMatchObject({ usable: false, note: '超过本次受扰覆盖时间预算，保留基准覆盖' });
  });

  it('旧缓存或缺失结果明确提示重新计算，不以基准冒充受扰覆盖', () => {
    const legacy = v6Case().cache;
    expect(coverageInterferenceSummary(legacy, 'D1')).toMatchObject({ state: 'NOT_PROVIDED', usable: false });
    const missing = withInterference({ state: 'MISSING', reason: '覆盖结果尚未计入方案冻结干扰源，请在网络规划重新计算冻结覆盖',
      version: 'INTERFERENCE-DEFAULT-1', sources: [], devices: [] });
    expect(readFrozenCoverageCache(missing.cache, missing.f.query, missing.f.parameters)).toEqual(missing.cache);
    expect(coverageInterferenceSummary(missing.cache, 'D1')).toMatchObject({ state: 'MISSING', usable: false });
    expect(applyCoverageView(overlay(missing.cache), missing.cache.interference, 'effective')!.interference).toBeUndefined();
  });
});
