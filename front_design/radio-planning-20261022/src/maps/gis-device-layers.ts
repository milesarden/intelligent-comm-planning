import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import VectorSource from 'ol/source/Vector';
import Cluster from 'ol/source/Cluster';
import VectorLayer from 'ol/layer/Vector';
import { Circle, Fill, RegularShape, Stroke, Style, Text } from 'ol/style';
import { projectCoordinate } from './layers';
import { GIS_SITUATION_LABELS, gisSymbol } from './gis-symbols';
import { GIS_DEVICE_COLORS, GIS_DEVICE_TYPES, gisDeviceStatus, gisDeviceSummary, gisDeviceTone } from './gis-device-display';
import type { GisDeviceMapFrame, GisDevicePoint, GisDeviceSettings } from './gis-device-display';

const alphaColor = (color: string, opacity: number) => opacity === 1 ? color : color + Math.round(opacity * 255).toString(16).padStart(2, '0');
function caption(text: string, color: string, offsetY: number, zIndex: number, offsetX = 0, opacity = 1, secondary = false) {
  return new Style({ text: new Text({ text, offsetY, offsetX, font: secondary ? '10px Microsoft YaHei' : '11px Microsoft YaHei', declutterMode: 'declutter',
    fill: new Fill({ color: alphaColor(color, opacity) }),
    stroke: secondary ? new Stroke({ color: alphaColor('#142638', opacity), width: 2 }) : undefined,
    backgroundFill: secondary ? undefined : new Fill({ color: alphaColor('#0c1b2d', opacity * 0.91) }),
    padding: secondary ? undefined : [3, 4, 3, 4] }), zIndex });
}
// 每种设备使用不同轮廓和文字，颜色只表示它自己的运行状态。
export function gisDeviceStyles(points: readonly GisDevicePoint[], settings: GisDeviceSettings, selectedId: string, near = true): Style[] {
  if (!points.length) return [];
  const summary = gisDeviceSummary(points), selected = points.some(row => row.id === selectedId);
  const zIndex = summary.faults ? (selected ? 60 : 50) : selected ? 40 : summary.alerts ? 30 : 20;
  const manual = points.some(row => row.manualStation), styles: Style[] = [];
  if (points.length === 1) {
    const row = points[0], opacity = settings[row.deviceClass].opacity, color = GIS_DEVICE_COLORS[gisDeviceTone(row)];
    const icon = gisSymbol('radio',selected,color);
    icon.setOpacity(opacity);
    styles.push(new Style({ image: icon, zIndex }));
    const status = gisDeviceStatus(row) + (row.offShelf ? ' · 已下架' : '');
    if (near || selected) {
      styles.push(caption(`${row.deviceClass} · ${status}`, color, -21, zIndex, 0, opacity, true));
    } else if (row.status !== 'NORMAL' || row.alert !== false || row.offShelf) {
      styles.push(caption(status, color, -21, zIndex, 0, opacity));
    }
    if (selected) styles.push(caption(row.id, '#e4f3ff', 25, zIndex, 0, opacity));
    if (manual || selected) {
      const ring = new Circle({ radius: selected ? 17 : 15, declutterMode: 'none', stroke: new Stroke({ color: manual ? '#dcb976' : '#ffffff', width: 2 }) });
      ring.setOpacity(opacity); styles.unshift(new Style({ image: ring, zIndex: zIndex - 1 }));
    }
    return styles;
  }
  // 混合聚合的公共圆点只作选择入口；类别数量各自遵守所属图层透明度。
  const opacity = points.reduce((sum, row) => sum + settings[row.deviceClass].opacity, 0) / points.length;
  const statusColor = summary.faults ? GIS_DEVICE_COLORS.FAULT : summary.alerts ? GIS_DEVICE_COLORS.ALERT : undefined;
  styles.push(new Style({ image: new Circle({ radius: selected ? 19 : 16, declutterMode: 'none', fill: new Fill({ color: alphaColor('#143e63', opacity) }),
    stroke: new Stroke({ color: alphaColor(statusColor ?? (selected ? '#ffffff' : manual ? '#dcb976' : '#52a8db'), opacity), width: statusColor || selected || manual ? 3 : 1.5 }) }),
    text: new Text({ text: String(summary.count), declutterMode: 'none', font: 'bold 12px Microsoft YaHei', fill: new Fill({ color: alphaColor('#e1f2ff', opacity) }) }), zIndex }));
  if (statusColor && (selected || manual)) styles.push(new Style({
    image: new Circle({ radius: selected ? 24 : 21, declutterMode: 'none', stroke: new Stroke({ color: alphaColor(selected ? '#ffffff' : '#dcb976', opacity), width: 2 }) }), zIndex: zIndex - 1,
  }));
  for (const type of GIS_DEVICE_TYPES) if ((near || selected) && summary[type]) styles.push(caption(`${type === 'HF' ? '◇' : '□'} ${type} ${summary[type]}`,
    '#c5e4fa', 23, zIndex, summary.HF && summary.VUHF ? (type === 'HF' ? -25 : 25) : 0, settings[type].opacity, true));
  const warning = [summary.faults ? `故障 ${summary.faults}` : '', summary.alerts ? `告警 ${summary.alerts}` : ''].filter(Boolean).join(' · ');
  if (warning) styles.push(caption(warning, summary.faults ? GIS_DEVICE_COLORS.FAULT : GIS_DEVICE_COLORS.ALERT, -29, zIndex));
  // 聚合仍按原几何分组，缺省观测数量单独提示，不归入正常。
  const unknown = points.filter(row => row.status === null || row.alert === null).length;
  if (unknown) styles.push(caption(`状态/告警未提供 ${unknown}`, GIS_DEVICE_COLORS.UNKNOWN, warning ? -48 : -29, zIndex));
  if (manual) styles.push(caption('含人工站点', '#dcb976', 48, zIndex));
  return styles;
}

export function createGisDeviceLayer() {
  const source = new VectorSource<Feature<Point>>();
  const clusters = new Cluster({ distance: 36, source, createCluster: (geometry, features) =>
    new Feature({ geometry, features, kind: 'gis-device-cluster' }) });
  let current: GisDeviceMapFrame | undefined, signature = '', disposed = false, styleVersion = 0;
  const styles = new WeakMap<Feature, { version: number; selected: string; near: boolean; value: Style[] }>();
  const layer = new VectorLayer({ source: clusters, declutter: 'gis-device-captions', style: (feature, resolution) => {
    if (!current) return [];
    const item = feature as Feature, cached = styles.get(item);
    const near = resolution <= GIS_SITUATION_LABELS.bandCountResolution;
    if (cached?.version === styleVersion && cached.selected === current.selectedDeviceId && cached.near === near) return cached.value;
    const rows = (item.get('features') as Feature[]).map(member => member.get('devicePoint') as GisDevicePoint)
      .filter(row => current!.settings[row.deviceClass].visible && current!.settings[row.deviceClass].opacity > 0);
    const value = gisDeviceStyles(rows, current.settings, current.selectedDeviceId, near);
    styles.set(item, { version: styleVersion, selected: current.selectedDeviceId, near, value }); return value;
  } });
  return {
    layer,
    update(frame?: GisDeviceMapFrame) {
      if (disposed) return;
      const previous = current;
      current = frame; styleVersion++; layer.setVisible(!!frame);
      // 同一批几何在所有透明度下复用。保留对替换后的等值数组的兼容。
      if (previous?.points !== frame?.points) {
        const next = frame ? JSON.stringify(frame.points) : '';
        if (next !== signature) {
          signature = next; source.clear();
          source.addFeatures((frame?.points ?? []).map(row => new Feature({ geometry: new Point(projectCoordinate(row.coordinate)), devicePoint: row })));
        }
      }
      layer.changed();
    },
    pick(feature: Feature) {
      if (!current || !layer.getVisible() || !clusters.getFeatures().includes(feature)) return;
      const ids = (feature.get('features') as Feature[]).map(member => member.get('devicePoint') as GisDevicePoint)
        .filter(row => current!.settings[row.deviceClass].visible && current!.settings[row.deviceClass].opacity > 0).map(row => row.id);
      if (!ids.length || ids.some(id => !current!.points.some(row => row.id === id))) return;
      return { ids, version: current.version };
    },
    dispose() { disposed = true; current = undefined; clusters.setSource(null); clusters.dispose(); source.dispose(); layer.dispose(); },
  };
}
