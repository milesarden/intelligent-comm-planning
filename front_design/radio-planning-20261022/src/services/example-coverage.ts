import type { GisNetwork } from '../types/gis-plan';
import type { FrozenCoverageAnchor, FrozenCoverageCache, FrozenCoverageParameters } from '../types/frozen-coverage';
import { readFrozenCoverageCache } from './frozen-coverage-decode';

export interface ExampleCoverageEntry {
  id: string;
  status: 'COMPLETE' | 'SKIPPED' | 'UNAVAILABLE';
  reasons: string[];
  sha256?: string;
}
export interface ExampleCoverageIndex {
  anchor: FrozenCoverageAnchor;
  parameters: FrozenCoverageParameters;
  devices: ExampleCoverageEntry[];
}

const validHash = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const validId = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,120}$/.test(value);

export function createExampleCoverageSource(plain: boolean, fetcher: typeof fetch = globalThis.fetch) {
  const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
  const root = `${base}maps/example-coverage/${plain ? 'plain' : 'hills'}`;
  return {
    async index(network: GisNetwork, signal: AbortSignal): Promise<ExampleCoverageIndex> {
      const response = await fetcher(`${root}/index.json`, { signal, cache: 'no-store' });
      if (!response.ok) throw new Error('内置覆盖目录加载失败。');
      const data: ExampleCoverageIndex = await response.json();
      const { identity } = network;
      const allowed = new Set(network.devices.map(device => device.id)), seen = new Set<string>();
      if (!data?.anchor || data.anchor.plan_id !== identity.plan_id || data.anchor.task_id !== identity.task_id ||
        data.anchor.snapshot_id !== identity.snapshot_id || data.anchor.resource_revision !== identity.resource_revision ||
        data.anchor.input_version !== identity.input_version || data.anchor.condition_version !== identity.condition_version ||
        !validHash(data.anchor.terrain_fingerprint) ||
        data.anchor.engine_version !== 'V01-6' || !Array.isArray(data.devices) || data.devices.length !== allowed.size) {
        throw new Error('内置覆盖目录与当前场景身份不一致。');
      }
      for (const row of data.devices) {
        if (!row || !validId(row.id) || !allowed.has(row.id) || seen.has(row.id) ||
          !['COMPLETE', 'SKIPPED', 'UNAVAILABLE'].includes(row.status) ||
          !Array.isArray(row.reasons) || !row.reasons.every(reason => typeof reason === 'string') ||
          (row.status === 'COMPLETE' ? !validHash(row.sha256) : row.sha256 !== undefined)) {
          throw new Error('内置覆盖目录包含无效设备记录。');
        }
        seen.add(row.id);
      }
      return data;
    },
    async device(index: ExampleCoverageIndex, entry: ExampleCoverageEntry, signal: AbortSignal): Promise<FrozenCoverageCache> {
      const url = `${root}/${encodeURIComponent(entry.id)}.json?v=${entry.sha256}`;
      async function read(cache?: RequestCache) {
        const response = await fetcher(url, { signal, cache });
        if (!response.ok) throw new Error('设备覆盖文件加载失败。');
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > 24 * 1024 * 1024) throw new Error('覆盖文件超出大小限制。');
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        const hash = Array.from(new Uint8Array(digest), part => part.toString(16).padStart(2, '0')).join('');
        return hash === entry.sha256 ? bytes : null;
      }
      const bytes = await read() ?? await read('reload');
      if (!bytes) throw new Error('设备覆盖文件校验失败。');
      const raw: FrozenCoverageCache = JSON.parse(new TextDecoder().decode(bytes));
      const a = index.anchor;
      const bandwidthSelection = raw?.bandwidth_selection_id && raw?.bandwidth_selection_hash
        ? { selectionId: raw.bandwidth_selection_id, selectionHash: raw.bandwidth_selection_hash } : undefined;
      const cache = readFrozenCoverageCache(raw, { context: 'gis', planId: a.plan_id, taskId: a.task_id,
        snapshotId: a.snapshot_id, resourceRevision: a.resource_revision, engineVersion: 'V01-6', bandwidthSelection }, index.parameters);
      if (cache.state !== 'HIT' || cache.result?.devices.length !== 1 || cache.result.devices[0]?.device_id !== entry.id ||
        cache.result.devices[0].status !== 'COMPLETE' ||
        (Object.keys(a) as (keyof FrozenCoverageAnchor)[]).some(key => cache.anchor[key] !== a[key])) {
        throw new Error('覆盖文件与当前设备或示例来源不一致。');
      }
      return cache;
    },
  };
}
