type CoverageRgb = readonly [number, number, number];

export const coverageStrength = {
  WEAK: [45, 120, 215],
  MEDIUM: [250, 212, 50],
  STRONG: [215, 38, 38],
} as const satisfies Record<string, CoverageRgb>;

export const coverageOpacity = 179;
export const coverageBoundary: CoverageRgb = [45, 120, 215];

export function coverageColorCss(color: CoverageRgb) {
  return 'rgb(' + color.join(', ') + ')';
}

// 颜色对应固定接收功率，格面是否达标由覆盖计算决定。
export const coveragePowerBands = [
  { label: '强', range: '≥ −70', minimum: -70, color: coverageStrength.STRONG },
  { label: '较强', range: '−80 至 < −70', minimum: -80, color: [247, 128, 40] },
  { label: '中等', range: '−90 至 < −80', minimum: -90, color: coverageStrength.MEDIUM },
  { label: '较弱', range: '−100 至 < −90', minimum: -100, color: [72, 178, 86] },
  { label: '弱', range: '< −100', minimum: -Infinity, color: coverageStrength.WEAK },
] as const satisfies readonly { label: string; range: string; minimum: number; color: CoverageRgb }[];

export function receivedPowerColor(dbm: number): CoverageRgb {
  return coveragePowerBands.find(band => dbm >= band.minimum)?.color ?? coverageStrength.WEAK;
}
