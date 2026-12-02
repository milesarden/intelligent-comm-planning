import { fromLonLat } from 'ol/proj';
import type Layer from 'ol/layer/Layer';
import type { FrameState } from 'ol/Map';
import { attenuateCoverageColor, coverageBoundary, receivedPowerColor, receivedPowerScale, coverageOpacity, coverageShadowOpacity, coverageStrength } from './frozen-coverage-palette';
import type { FrozenCoverageDisplay, FrozenCoverageFeature } from '../types/frozen-coverage';

export const COVERAGE_RASTER_LIMITS = {
  edge: 1024,
  pixels: 1024 * 1024,
  cells: 50000,
  cacheBytes: 16 * 1024 * 1024,
  screenPixels: 4 * 1024 * 1024,
  screenEdge: 3072,
} as const;
type Extent = [number, number, number, number];
interface Cell {
  extent: Extent;
  field: number;
  power: number | undefined;
  grade: number;
  diffracted: boolean;
}
export interface CoverageRaster {
  width: number;
  height: number;
  extent: Extent;
  pixels: Uint8ClampedArray;
  blurPixels: number;
  pixelMeters: number;
  sourceCells: number;
}
const palettes = [coverageStrength.WEAK, coverageStrength.MEDIUM, coverageStrength.STRONG];

// 只接受矩形地形格。异形、缺口及旧版图形继续走原矢量显示。
function cell(feature: FrozenCoverageFeature): Cell | null {
  const p = feature.properties,
    geometry = feature.geometry;
  if (
    !p.is_coverage ||
    p.surface_kind !== 'TERRAIN_CELL' ||
    geometry?.type !== 'Polygon' ||
    geometry.coordinates.length !== 1
  )
    return null;
  const ring = geometry.coordinates[0];
  if (
    !ring ||
    ring.length !== 5 ||
    ring.some((point) => point.length !== 2 || point.some((value) => !Number.isFinite(value)))
  )
    return null;
  if (ring[0][0] !== ring[4][0] || ring[0][1] !== ring[4][1]) return null;
  const xs = [...new Set(ring.slice(0, 4).map((point) => point[0]))].sort((a, b) => a - b),
    ys = [...new Set(ring.slice(0, 4).map((point) => point[1]))].sort((a, b) => a - b);
  if (
    xs.length !== 2 ||
    ys.length !== 2 ||
    xs[0] >= xs[1] ||
    ys[0] >= ys[1] ||
    xs[0] < -180 ||
    xs[1] > 180 ||
    Math.abs(ys[0]) >= 85 ||
    Math.abs(ys[1]) >= 85
  )
    return null;
  if (
    new Set(ring.slice(0, 4).map((point) => point.join(','))).size !== 4 ||
    ring.slice(1).some((point, i) => point[0] !== ring[i][0] && point[1] !== ring[i][1])
  )
    return null;
  if (typeof p.field_strength_dbuvm !== 'number' || !Number.isFinite(p.field_strength_dbuvm))
    return null;
  const grade = ['WEAK', 'MEDIUM', 'STRONG'].indexOf(p.strength_class ?? '');
  if (grade < 0) return null;
  const sw = fromLonLat([xs[0], ys[0]]),
    ne = fromLonLat([xs[1], ys[1]]);
  return { extent: [sw[0], sw[1], ne[0], ne[1]], field: p.field_strength_dbuvm, power: p.rx_power_dbm, grade,
    diffracted: showsTerrainDiffraction(p) };
}

export function showsTerrainDiffraction(properties: FrozenCoverageFeature['properties']) {
  return properties.surface_kind === 'TERRAIN_CELL' && properties.los === false && properties.propagation_mode !== 'SKYWAVE';
}

// Interpolate the scalar dBm values inside the original mask. Each pass stops
// at mask and terrain-shadow boundaries, including one-cell holes.
function interpolatePower(samples: Float32Array, mask: Uint8ClampedArray, width: number, height: number) {
  const horizontal = samples.slice();
  const result = samples.slice();
  for (const [input, output, stride] of [[samples, horizontal, 1], [horizontal, result, width]] as const) {
    for (let i = 0; i < input.length; i++) {
      const state = mask[i * 4 + 3];
      if (!state) continue;
      const position = stride === 1 ? i % width : Math.floor(i / width);
      const end = stride === 1 ? width : height;
      let sum = input[i] * 4, weight = 4;
      for (const direction of [-1, 1]) {
        for (let distance = 1; distance <= 3; distance++) {
          const step = direction * distance, neighbor = i + step * stride;
          if (position + step < 0 || position + step >= end || mask[neighbor * 4 + 3] !== state) break;
          sum += input[neighbor] * (4 - distance);
          weight += 4 - distance;
        }
      }
      output[i] = sum / weight;
    }
  }
  return result;
}

function maskAlpha(pixels: Uint8ClampedArray, index: number) { return pixels[index * 4 + 3]; }

// 仅生成显示颜色与透明度；不插补、修改或返回任何新的场强/门限/覆盖判定。
export function buildCoverageRaster(
  features: readonly FrozenCoverageFeature[],
  mode: FrozenCoverageDisplay,
  demBox: readonly number[],
): CoverageRaster | null {
  if (
    !features.length ||
    features.length > COVERAGE_RASTER_LIMITS.cells ||
    demBox.length !== 4 ||
    demBox.some((value) => !Number.isFinite(value)) ||
    demBox[0] >= demBox[2] ||
    demBox[1] >= demBox[3] ||
    demBox[0] < -180 ||
    demBox[2] > 180 ||
    Math.abs(demBox[1]) >= 85 ||
    Math.abs(demBox[3]) >= 85
  )
    return null;
  const cells: Cell[] = [];
  let west = Infinity,
    south = Infinity,
    east = -Infinity,
    north = -Infinity,
    smallest = Infinity, powerMin = Infinity, powerMax = -Infinity;
  for (const feature of features) {
    const row = cell(feature);
    if (!row) return null;
    if (mode === 'field' && !Number.isFinite(row.power)) continue;
    const [w, s, e, n] = row.extent;
    cells.push(row);
    if (Number.isFinite(row.power)) { powerMin = Math.min(powerMin, row.power!); powerMax = Math.max(powerMax, row.power!); }
    west = Math.min(west, w);
    south = Math.min(south, s);
    east = Math.max(east, e);
    north = Math.max(north, n);
    smallest = Math.min(smallest, e - w, n - s);
  }
  const demSW = fromLonLat([demBox[0], demBox[1]]),
    demNE = fromLonLat([demBox[2], demBox[3]]);
  if (
    west < demSW[0] - 0.01 ||
    south < demSW[1] - 0.01 ||
    east > demNE[0] + 0.01 ||
    north > demNE[1] + 0.01 ||
    !Number.isFinite(smallest) ||
    smallest <= 0
  )
    return null;
  // 常规格每边约8像素；超大格网降低显示分辨率，绝不分配无上限画布。
  const pixelMeters = Math.max(smallest / 8, (east - west) / 1014, (north - south) / 1014);
  const pad = pixelMeters;
  west = Math.max(demSW[0], west - pad);
  south = Math.max(demSW[1], south - pad);
  east = Math.min(demNE[0], east + pad);
  north = Math.min(demNE[1], north + pad);
  const width = Math.max(1, Math.ceil((east - west) / pixelMeters)),
    height = Math.max(1, Math.ceil((north - south) / pixelMeters));
  if (
    width > COVERAGE_RASTER_LIMITS.edge ||
    height > COVERAGE_RASTER_LIMITS.edge ||
    width * height > COVERAGE_RASTER_LIMITS.pixels
  )
    return null;
  const source = new Uint8ClampedArray(width * height * 4),
    powers = mode === 'field' ? new Float32Array(width * height) : null,
    dx = (east - west) / width,
    dy = (north - south) / height;
  // 重叠只取已有较强等级/较高场强的颜色，避免多频半透明重复填色造成发亮。
  cells.sort((a, b) =>
    (mode === 'field' ? a.power! - b.power! : a.grade - b.grade || a.field - b.field)
      || Number(b.diffracted) - Number(a.diffracted),
  );
  for (const row of cells) {
    const [w, s, e, n] = row.extent,
      color = row.diffracted ? attenuateCoverageColor(palettes[row.grade]) : palettes[row.grade];
    const x0 = Math.max(0, Math.ceil((w - west) / dx - 0.5)),
      x1 = Math.min(width, Math.ceil((e - west) / dx - 0.5)),
      y0 = Math.max(0, Math.ceil((north - n) / dy - 0.5)),
      y1 = Math.min(height, Math.ceil((north - s) / dy - 0.5));
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        if (powers) powers[i / 4] = row.power!;
        source[i] = color[0];
        source[i + 1] = color[1];
        source[i + 2] = color[2];
        source[i + 3] = row.diffracted ? coverageShadowOpacity : coverageOpacity;
      }
  }
  const pixels = mode === 'boundary' ? new Uint8ClampedArray(source.length)
    : source;
  if (powers) {
    const interpolated = interpolatePower(powers, source, width, height);
    const scale = receivedPowerScale(powerMin, powerMax);
    const palette = Array.from({ length: 501 }, (_, index) => receivedPowerColor(
      scale.minimum + (scale.maximum - scale.minimum) * index / 500, scale));
    const factor = 500 / (scale.maximum - scale.minimum);
    for (let i = 0; i < interpolated.length; i++) {
      const offset = i * 4;
      if (!source[offset + 3]) continue;
      const rgb = palette[Math.max(0, Math.min(500, Math.round((interpolated[i] - scale.minimum) * factor)))];
      const x = i % width;
      if (x === 0 || x === width - 1 || i < width || i >= interpolated.length - width ||
          !maskAlpha(source, i - 1) || !maskAlpha(source, i + 1) ||
          !maskAlpha(source, i - width) || !maskAlpha(source, i + width)) {
        source[offset + 3] = Math.round(source[offset + 3] * 0.75);
      }
      source[offset] = rgb[0];
      source[offset + 1] = rgb[1];
      source[offset + 2] = rgb[2];
    }
  }
  if (mode === 'boundary') {
    const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && source[(y * width + x) * 4 + 3];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (filled(x, y) && !(filled(x-1, y) && filled(x+1, y) && filled(x, y-1) && filled(x, y+1))) {
        pixels.set([...coverageBoundary, 220], (y * width + x) * 4);
      }
    }
  }
  return {
    width,
    height,
    extent: [west, south, east, north],
    pixels,
    blurPixels: mode === 'field' ? 3 : 0,
    pixelMeters,
    sourceCells: features.length,
  };
}

// 缓存只保留有限显示像素，不强引用整份冻结业务结果。
const cache = new Map<string, CoverageRaster>();
let cacheBytes = 0;
export function cachedCoverageRaster(
  key: string,
  features: readonly FrozenCoverageFeature[],
  mode: FrozenCoverageDisplay,
  demBox: readonly number[],
) {
  let hash = 2166136261;
  const add = (value: string) => {
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  };
  add(JSON.stringify(demBox));
  for (const feature of features)
    add(
      JSON.stringify([
        feature.geometry,
        feature.properties.strength_class,
        feature.properties.field_strength_dbuvm,
        feature.properties.rx_power_dbm,
        showsTerrainDiffraction(feature.properties),
      ]),
    );
  const id = key + '|' + mode + '|' + features.length + '|' + (hash >>> 0),
    existing = cache.get(id);
  if (existing) {
    cache.delete(id);
    cache.set(id, existing);
    return existing;
  }
  const raster = buildCoverageRaster(features, mode, demBox);
  if (!raster) return null;
  while (cache.size && cacheBytes + raster.pixels.byteLength > COVERAGE_RASTER_LIMITS.cacheBytes) {
    const oldest = cache.keys().next().value!;
    cacheBytes -= cache.get(oldest)!.pixels.byteLength;
    cache.delete(oldest);
  }
  cache.set(id, raster);
  cacheBytes += raster.pixels.byteLength;
  return raster;
}

export function coverageScreenSize(size: readonly number[], pixelRatio: number) {
  if (size.length !== 2 || size.some((value) => !Number.isFinite(value) || value <= 0)) return null;
  const ratio = Math.min(
    Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1,
    2,
    COVERAGE_RASTER_LIMITS.screenEdge / Math.max(...size),
    Math.sqrt(COVERAGE_RASTER_LIMITS.screenPixels / (size[0] * size[1])),
  );
  return {
    width: Math.max(1, Math.floor(size[0] * ratio)),
    height: Math.max(1, Math.floor(size[1] * ratio)),
    ratio,
  };
}

// 保留VectorLayer/source供既有定位与来源检查；渲染时只贴一次合成图。
export function attachCoverageRaster(
  layer: Pick<Layer, 'render' | 'dispose' | 'getOpacity' | 'set'>,
  raster: CoverageRaster,
) {
  const fallback = layer.render.bind(layer),
    dispose = layer.dispose.bind(layer);
  let image: HTMLCanvasElement | null = null,
    screen: HTMLCanvasElement | null = null,
    container: HTMLDivElement | null = null,
    disposed = false;
  layer.render = (frame: FrameState | null, target: HTMLElement) => {
    if (disposed) return null;
    if (!frame || typeof document === 'undefined' || typeof document.createElement !== 'function')
      return fallback(frame, target);
    const size = coverageScreenSize(frame.size, frame.pixelRatio);
    if (!size) return null;
    if (!image) {
      image = document.createElement('canvas');
      image.width = raster.width;
      image.height = raster.height;
      const context = image.getContext('2d');
      if (!context) {
        image = null;
        return fallback(frame, target);
      }
      const data = context.createImageData(raster.width, raster.height);
      data.data.set(raster.pixels);
      context.putImageData(data, 0, 0);
    }
    if (!screen) {
      screen = document.createElement('canvas');
      screen.className = 'frozen-coverage-raster';
      Object.assign(screen.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        pointerEvents: 'none',
      });
      // OL can reuse a bare canvas as the following vector layer's target.
      // Keep the transformed raster context isolated from nodes and labels.
      container = document.createElement('div');
      container.className = 'ol-layer frozen-coverage-layer';
      Object.assign(container.style, {
        position: 'absolute', width: '100%', height: '100%', pointerEvents: 'none',
      });
      container.appendChild(screen);
    }
    if (screen.width !== size.width) screen.width = size.width;
    if (screen.height !== size.height) screen.height = size.height;
    screen.style.width = frame.size[0] + 'px';
    screen.style.height = frame.size[1] + 'px';
    const context = screen.getContext('2d');
    if (!context) return fallback(frame, target);
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
    context.save();
    context.globalAlpha = layer.getOpacity();
    context.imageSmoothingEnabled = false;
    const [a, b, c, d, e, f] = frame.coordinateToPixelTransform,
      [west, south, east, north] = raster.extent,
      sx = (east - west) / raster.width,
      sy = (south - north) / raster.height,
      r = size.ratio;
    context.setTransform(
      a * sx * r,
      b * sx * r,
      c * sy * r,
      d * sy * r,
      (a * west + c * north + e) * r,
      (b * west + d * north + f) * r,
    );
    context.drawImage(image, 0, 0);
    context.restore();
    return container;
  };
  layer.dispose = () => {
    if (!disposed) {
      disposed = true;
      for (const canvas of [image, screen])
        if (canvas) {
          canvas.remove();
          canvas.width = 0;
          canvas.height = 0;
        }
      image = null;
      screen = null;
      container?.remove();
      container = null;
    }
    dispose();
  };
  layer.set('coverageDisplaySmoothing', {
    kind: 'CACHED_CELL_RASTER',
    maximumEdgeCells: 0,
    width: raster.width,
    height: raster.height,
    sourceCells: raster.sourceCells,
  });
}
