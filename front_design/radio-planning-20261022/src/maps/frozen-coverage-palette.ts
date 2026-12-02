type CoverageRgb = readonly [number, number, number];

export const coverageStrength = {
  WEAK: [62, 89, 217],
  MEDIUM: [66, 161, 252],
  STRONG: [205, 141, 255],
} as const satisfies Record<string, CoverageRgb>;

const fieldColors = [coverageStrength.WEAK, coverageStrength.MEDIUM, [139, 151, 255], coverageStrength.STRONG] as const;
export const coverageOpacity = 154;
export const coverageShadowOpacity = 78;
const terrainTint: CoverageRgb = [40, 46, 110];

export function attenuateCoverageColor(color: CoverageRgb): CoverageRgb {
  const blend = (channel: 0 | 1 | 2) => Math.round((color[channel] + terrainTint[channel]) / 2);
  return [blend(0), blend(1), blend(2)];
}
export const coverageBoundary: CoverageRgb = [131, 171, 255];

export function coverageColorCss(color: CoverageRgb) {
  return 'rgb(' + color.join(', ') + ')';
}

export function coverageFieldColor(proportion: number): CoverageRgb {
  const position = Math.max(0, Math.min(1, proportion)) * 3;
  const index = Math.min(2, Math.floor(position)), fraction = position - index;
  const from = fieldColors[index], to = fieldColors[index + 1];
  const mix = (channel: 0 | 1 | 2) => Math.round(from[channel] + (to[channel] - from[channel]) * fraction);
  return [mix(0), mix(1), mix(2)];
}

export const coverageFieldGradient = 'linear-gradient(to right, ' + fieldColors.map(coverageColorCss).join(', ') + ')';
export const coverageShadowSwatch = coverageColorCss(attenuateCoverageColor(coverageStrength.MEDIUM));

// Fixed dBm scale shared across devices. Sensitivity and coverage are decided by the solver.
export const coveragePowerBands = [
  { label: '很弱', range: '< −110', center: -115, color: [37, 81, 232] },
  { label: '弱', range: '−110 至 < −100', center: -105, color: [32, 220, 232] },
  { label: '中等', range: '−100 至 < −90', center: -95, color: [59, 216, 83] },
  { label: '较强', range: '−90 至 < −80', center: -85, color: [249, 230, 54] },
  { label: '强', range: '−80 至 < −70', center: -75, color: [255, 145, 45] },
  { label: '很强', range: '≥ −70', center: -65, color: [235, 49, 69] },
] as const satisfies readonly {label:string;range:string;center:number;color:CoverageRgb}[];

export interface PowerScale {
  minimum: number;
  maximum: number;
  local: boolean;
  bands: readonly {label: string; range: string; color: CoverageRgb}[];
}

export function receivedPowerScale(minimum: number, maximum: number): PowerScale {
  const fixed = { minimum: -115, maximum: -65, local: false, bands: coveragePowerBands };
  const bucket = (value: number) => Math.max(0, Math.min(5, Math.floor((value + 120) / 10)));
  if (maximum - minimum < 5 || bucket(minimum) !== bucket(maximum)) return fixed;
  const step = (maximum - minimum) / 5;
  return { minimum, maximum, local: true, bands: coveragePowerBands.map((band, index) => {
    const edge = (offset: number) => (minimum + step * (index + offset)).toFixed(1);
    const range = index === 0 ? `≤ ${edge(0.5)}`
      : index === 5 ? `> ${edge(-0.5)}`
      : `> ${edge(-0.5)} 至 ${edge(0.5)}`;
    return { ...band, range };
  }) };
}

export function receivedPowerColor(dbm: number, scale: PowerScale): CoverageRgb {
  const position = Math.min(5, Math.max(0, (dbm - scale.minimum) * 5 / (scale.maximum - scale.minimum)));
  const index = Math.min(4, Math.floor(position));
  const from = coveragePowerBands[index].color, to = coveragePowerBands[index + 1].color;
  const mix = (channel: 0 | 1 | 2) => Math.round(from[channel] + (to[channel] - from[channel]) * (position - index));
  return [mix(0), mix(1), mix(2)];
}
