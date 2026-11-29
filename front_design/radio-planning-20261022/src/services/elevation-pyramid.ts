import type { Bounds } from '../types/resource-read';

export interface ElevationPyramid {
  url: string;
  minZoom: number;
  maxZoom: number;
  sampleTileSize: number;
  width: number;
  height: number;
  pixelLon: number;
  pixelLat: number;
  minimum: number;
  maximum: number;
}

export function readElevationPyramid(raw: unknown, extent: Bounds, url: string): ElevationPyramid {
  if (!raw || typeof raw !== 'object') throw new Error('高程瓦片元数据无效。');
  const data = raw as ElevationPyramid & { version: number };
  const { minZoom, maxZoom, sampleTileSize, width, height, pixelLon, pixelLat, minimum, maximum } = data;
  if (data.version !== 1 || ![minZoom, maxZoom, sampleTileSize, width, height, minimum, maximum].every(Number.isInteger)
    || minZoom < 0 || maxZoom < minZoom || maxZoom > 22 || sampleTileSize !== 256
    || width <= 0 || height <= 0 || minimum > maximum
    || ![pixelLon, pixelLat].every(value => Number.isFinite(value) && value > 0)
    || Math.abs(width * pixelLon - (extent[2] - extent[0])) > 1e-8
    || Math.abs(height * pixelLat - (extent[3] - extent[1])) > 1e-8) {
    throw new Error('高程瓦片元数据无效。');
  }
  return { url, minZoom, maxZoom, sampleTileSize, width, height, pixelLon, pixelLat, minimum, maximum };
}

export function createElevationSampler(pyramid: ElevationPyramid, extent: Bounds) {
  const { url, sampleTileSize: size, width, height, pixelLon, pixelLat } = pyramid;
  let cached: { key: string; image: ImageData } | undefined;

  return async (lon: number, lat: number, signal: AbortSignal): Promise<number | null> => {
    const column = Math.floor((lon - extent[0]) / pixelLon);
    const row = Math.floor((extent[3] - lat) / pixelLat);
    if (!Number.isFinite(column) || !Number.isFinite(row)
      || column < 0 || row < 0 || column >= width || row >= height) return null;

    const key = `${Math.floor(column / size)}/${Math.floor(row / size)}`;
    if (cached?.key !== key) {
      const response = await fetch(`${url}/values/${key}.png`, { signal });
      if (!response.ok) throw new Error('采样瓦片加载失败。');
      const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' });
      try {
        signal.throwIfAborted();
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        if (!context || bitmap.width !== Math.min(size, width - Math.floor(column / size) * size)
          || bitmap.height !== Math.min(size, height - Math.floor(row / size) * size)) {
          throw new Error('采样瓦片无效。');
        }
        context.drawImage(bitmap, 0, 0);
        cached = { key, image: context.getImageData(0, 0, bitmap.width, bitmap.height) };
      } finally {
        bitmap.close();
      }
    }

    const { image } = cached;
    const offset = ((row % size) * image.width + column % size) * 4;
    return image.data[offset + 3] ? image.data[offset]! * 256 + image.data[offset + 1]! - 32768 : null;
  };
}
