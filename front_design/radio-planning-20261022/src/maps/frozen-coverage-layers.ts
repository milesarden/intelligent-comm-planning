import { coverageBoundary, receivedPowerColor, coverageOpacity, coverageStrength } from './frozen-coverage-palette';
import GeoJSON from 'ol/format/GeoJSON';
import VectorSource from 'ol/source/Vector';
import VectorLayer from 'ol/layer/Vector';
import { Circle,Fill,Stroke,Style,Text } from 'ol/style';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import { projectCoordinate } from './layers';
import { isLocalTerrainCell } from '../services/frozen-coverage-decode';
import type { FrozenCoverageOverlay,FrozenCoverageFeature } from '../types/frozen-coverage';
import { attachCoverageRaster,cachedCoverageRaster } from './frozen-coverage-raster';
import { GIS_SITUATION_LABELS } from './gis-symbols';

// 消去相邻格/色带的共享边，保留盲区内孔；不使用凸包或圆形补面。
export function coverageOutline(features:readonly FrozenCoverageFeature[]){
  const edges=new Map<string,{coordinates:number[][];properties:FrozenCoverageFeature['properties'];count:number}>();
  const polygons=new Set<string>();
  const pointKey=(point:number[])=>point.map(v=>v.toFixed(9)).join(',');
  for(const feature of features){
    if(feature.geometry?.type!=='Polygon')continue;
    const polygonKey=JSON.stringify(feature.geometry.coordinates.map(ring=>ring.map(pointKey)));
    if(polygons.has(polygonKey))continue;polygons.add(polygonKey);
    for(const ring of feature.geometry.coordinates){
      for(let i=1;i<ring.length;i++){
        const a=ring[i-1]!,b=ring[i]!,key=[pointKey(a),pointKey(b)].sort().join('|');
        const existing=edges.get(key);
        if(existing)existing.count++;else edges.set(key,{coordinates:[a,b],properties:feature.properties,count:1});
      }
    }
  }
  return [...edges.values()].filter(edge=>edge.count===1).map(edge=>({type:'Feature',properties:edge.properties,
    geometry:{type:'LineString',coordinates:edge.coordinates}}));
}

// 原生采样点不是等值面；HF静区和不可显示几何均不当成覆盖填色。
function selectedCoverageDevice(overlay:FrozenCoverageOverlay,snapshotId:string,planId?:string) {
  const provenance=overlay.result.provenance,selection=overlay.bandwidthSelection;
  const selectionMatches=['V01-3','V01-4','V01-5','V01-6'].includes(overlay.anchor.engine_version)
    ?provenance.bandwidth_selection_id===(selection?.selectionId??null)&&provenance.bandwidth_selection_hash===(selection?.selectionHash??null)
    :!selection;
  const frozenSourceMatches=overlay.anchor.engine_version!=='V01-6'||provenance.raw_snapshot_sha256===overlay.anchor.raw_snapshot_sha256
    &&provenance.frozen_tables_sha256===overlay.anchor.frozen_tables_sha256&&provenance.terrain_fingerprint===overlay.anchor.terrain_fingerprint;
  return overlay.anchor.snapshot_id===snapshotId&&(!planId||overlay.anchor.plan_id===planId)
    &&overlay.result.solution_id===snapshotId.slice(4)&&provenance.engine_version===overlay.anchor.engine_version
    &&overlay.result.schema_version===(['V01-4','V01-5','V01-6'].includes(overlay.anchor.engine_version)?2:1)&&selectionMatches&&frozenSourceMatches
    ?overlay.result.devices.find(row=>row.device_id===overlay.deviceId&&row.status==='COMPLETE'):undefined;
}

export function frozenCoverageDeviceLayer(overlay:FrozenCoverageOverlay,snapshotId:string,planId?:string,readonlySituation=false) {
  const device=selectedCoverageDevice(overlay,snapshotId,planId);
  const features:Feature[]=[];
  if(device&&Number.isFinite(device.lon)&&Number.isFinite(device.lat)) {
    const marker=new Feature({geometry:new Point(projectCoordinate([device.lon,device.lat])),kind:'frozen-coverage-device',objectId:device.node_id,deviceId:device.device_id});
    const image=new Circle({radius:6,fill:new Fill({color:'#174a50'}),stroke:new Stroke({color:'#ffffff',width:2}),
      declutterMode:readonlySituation?'none':undefined});
    const text=new Text({text:device.device_id,offsetX:15,offsetY:-18,textAlign:'left',
      font:readonlySituation?GIS_SITUATION_LABELS.font:'12px Microsoft YaHei',
      declutterMode:readonlySituation?'declutter':undefined,
      fill:new Fill({color:'#174453'}),backgroundFill:new Fill({color:'#f4f8fbef'}),padding:[3,5,3,5]});
    marker.setStyle(readonlySituation?[new Style({image}), new Style({text})]:new Style({image,text}));
    features.push(marker);
  }
  return new VectorLayer({source:new VectorSource({features}),zIndex:75,
    declutter:readonlySituation?GIS_SITUATION_LABELS.group:undefined});
}

export function interferenceDifferenceLayer(overlay: FrozenCoverageOverlay) {
  const difference = overlay.interference;
  if (!difference?.compare) return null;
  const features = [...coverageOutline(difference.before), ...difference.loss];
  if (!features.length) return null;
  const border = new Style({ stroke: new Stroke({ color: '#e9e1f5', width: 2.2, lineDash: [5, 5] }) });
  const loss = new Style({ fill: new Fill({ color: '#bf359d66' }), stroke: new Stroke({ color: '#9c1f7d', width: 0.7 }) });
  const source = new VectorSource({ features: new GeoJSON().readFeatures({ type: 'FeatureCollection', features },
    { dataProjection: 'EPSG:4326', featureProjection: 'EPSG:3857' }) });
  return new VectorLayer({ source, zIndex: 26,
    style: feature => feature.getGeometry()?.getType() === 'LineString' ? border : loss });
}

export function frozenCoverageLayer(overlay:FrozenCoverageOverlay,snapshotId:string,planId?:string) {
  const modern=['V01-5','V01-6'].includes(overlay.anchor.engine_version),local=overlay.anchor.engine_version==='V01-6';
  const device=selectedCoverageDevice(overlay,snapshotId,planId),provenance=overlay.result.provenance;
  const features=device?.computations.flatMap(part=>local&&part.shape!=='CELLS'?[]:part.geojson.features.filter(feature=>feature.geometry&&feature.properties.is_coverage
    &&(!local||feature.properties.device_id===device.device_id&&feature.properties.node_id===device.node_id&&feature.properties.freq_khz===part.freq_khz
      &&isLocalTerrainCell(feature,device,provenance.parameters,provenance.dem_bbox))))??[];
  const drawable=modern&&overlay.display==='boundary'?coverageOutline(features):features;
  const source=new VectorSource({features:new GeoJSON().readFeatures({type:'FeatureCollection',features:drawable},{dataProjection:'EPSG:4326',featureProjection:'EPSG:3857'})});
  const styles=new Map<string,Style>();
  const layer=new VectorLayer({source,zIndex:25,style:feature=>{
    if(modern){
      const mode=overlay.display??'field',grade=String(feature.get('strength_class'));
      const power = feature.get('rx_power_dbm');
      if (mode === 'field' && !Number.isFinite(power)) return undefined;
      const color = mode === 'field' ? receivedPowerColor(power)
        : coverageStrength[grade as keyof typeof coverageStrength] ?? coverageStrength.WEAK;
      const alpha = coverageOpacity / 255;
      const key = `${mode}:${color}:${alpha}`;
      let style = styles.get(key);
      if (!style) {
        style = new Style({
          fill: mode === 'boundary' ? undefined : new Fill({ color: [...color, alpha] }),
          stroke: mode === 'boundary' || feature.get('surface_kind') !== 'TERRAIN_CELL'
            ? new Stroke({ color: mode === 'boundary' ? overlay.comparisonColor ?? [...coverageBoundary, 0.86] : [...color, alpha],
              width: mode === 'boundary' ? 1.5 : 0.6 }) : undefined,
        });
        styles.set(key, style);
      }
      return style;
    }
    const margin=feature.get('margin_db'),bucket=typeof margin==='number'?Math.max(0,Math.min(3,Math.floor(margin/10))):-1;
    const key=String(bucket);let style=styles.get(key);
    if(!style){const color=bucket>=2 ? coverageStrength.STRONG : bucket===1 ? coverageStrength.MEDIUM : coverageStrength.WEAK;
      style=new Style({image:new Circle({radius:3,fill:new Fill({color:[...color,1]}),stroke:new Stroke({color:'#102538',width:0.5})}),fill:new Fill({color:[...color,0.3]}),stroke:new Stroke({color:[...color,0.9],width:1})});styles.set(key,style);
    }return style;
  }});
  // 仅同版、已筛选的 V6 真实矩形格面栅格化；旧几何及无画布环境沿原路径。
  if(local&&device&&features.length&&!overlay.comparisonColor){
    const key=JSON.stringify([overlay.anchor,overlay.bandwidthSelection??null,device.device_id]);
    const raster=cachedCoverageRaster(key,features,overlay.display??'field',provenance.dem_bbox);
    if(raster)attachCoverageRaster(layer,raster);
  }
  layer.set('frozenCoverageSnapshot',snapshotId);return layer;
}
