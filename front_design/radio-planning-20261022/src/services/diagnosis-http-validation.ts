import { ApiError } from './types';
import type { PlanVersion } from '../types/domain';
import type { DiagnosisContext, DiagnosisReadSources, DiagnosisVersionDetail, DiagnosisProgress, DiagnosisReadView, DiagnosisResult, DiagnosisRecord, DiagnosisReceipt, DiagnosisScenarioSummary, DiagnosisRunSummary, FaultInput } from '../types/diagnosis';
import type { PageResult } from '../types/data-access';
import { assertPropagationPaths } from './diagnosis-propagation';

const invalid=(field:string):never=>{throw new ApiError(`诊断响应字段无效：${field}`,'INVALID_DIAGNOSIS_RESPONSE');};
const object=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:invalid('object');
const array=(v:unknown):unknown[]=>Array.isArray(v)?v:invalid('array');
const text=(v:unknown,nullable=false):void=>{if(v===null&&nullable)return;if(typeof v!=='string'||v.length>20000)invalid('text');};
const id=(v:unknown):void=>{text(v);if(!(v as string).trim()||/[\u0000-\u001f\u007f]/.test(v as string))invalid('id');};
const number=(v:unknown,nullable=false,min=0,max=Infinity):void=>{if(v===null&&nullable)return;if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)invalid('number');};
const flag=(v:unknown,nullable=false):void=>{if(v===null&&nullable)return;if(typeof v!=='boolean')invalid('boolean');};
const strings=(v:unknown,unique=false):void=>{const a=array(v);a.forEach(x=>text(x));if(unique&&new Set(a).size!==a.length)invalid('duplicates');};
const enumValue=(v:unknown,choices:string[],nullable=false):void=>{if(v===null&&nullable)return;if(typeof v!=='string'||!choices.includes(v))invalid('enum');};
function unique(rows:unknown[],key='id'){const ids=rows.map(r=>object(r)[key]);ids.forEach(id);if(new Set(ids).size!==ids.length)invalid('duplicate ids');}

function fault(value:unknown):FaultInput{
  const v=object(value);enumValue(v.objectType,['NODE','DEVICE','LINK']);id(v.objectId);enumValue(v.faultType,['HW_FAILURE','LINK_DOWN','SW_CONFIG','EMI']);strings(v.symptomIds,true);text(v.occurTime,true);text(v.interferenceId,true);
  if(v.occurTime!==null&&!Number.isFinite(Date.parse(v.occurTime as string)))invalid('occurTime');return value as FaultInput;
}
export function readDiagnosisNetwork(value:unknown):PlanVersion{
  const v=object(value);['id','taskId','name','version','snapshotId','preset','state'].forEach(k=>id(v[k]));text(v.jobId,true);flag(v.sourceChanged);strings(v.notes);strings(v.stationIds,true);
  const input=object(v.inputSnapshot),nodes=array(input.stations),devices=array(input.devices),links=array(v.links);unique(nodes);unique(devices);unique(links);
  const nodeIds=new Set(nodes.map(n=>object(n).id)),deviceMap=new Map(devices.map(d=>{const r=object(d);return[r.id,r];}));
  for(const value of nodes){const n=object(value);text(n.name);const c=array(n.coordinate);if(c.length!==2)invalid('coordinate');number(c[0],false,-180,180);number(c[1],false,-90,90);number(n.elevationM,true,-12000,10000);enumValue(n.status,['NORMAL','FAULT','OFFLINE'],true);flag(n.alert,true);strings(n.parentIds);array(n.classes).forEach(k=>enumValue(k,['HF','VUHF']));['echelon','region','mobility'].forEach(k=>text(n[k]));flag(n.relayCapable);flag(n.key);}
  for(const value of devices){const d=object(value);['stationId','modelId','antennaId'].forEach(k=>id(d[k]));if(!nodeIds.has(d.stationId))invalid('device station');enumValue(d.status,['NORMAL','FAULT','OFFLINE'],true);flag(d.alert,true);['antennaHeightM','txPowerDbm','workFreqKhz'].forEach(k=>number(d[k],true,-1000));text(d.installedAt);}
  for(const value of links){const l=object(value);if(!nodeIds.has(l.a)||!nodeIds.has(l.b)||deviceMap.get(l.deviceA)?.stationId!==l.a||deviceMap.get(l.deviceB)?.stationId!==l.b)invalid('link ownership');enumValue(l.deviceClass,['HF','VUHF']);enumValue(l.state,['EXCELLENT','GOOD','WARNING','FAULT']);number(l.frequencyKhz);flag(l.backup);}
  if((v.stationIds as string[]).length!==nodes.length||(v.stationIds as string[]).some(i=>!nodeIds.has(i)))invalid('stationIds');
  const metrics=object(v.metrics);['coveragePercent','connectivityPercent','survivabilityPercent'].forEach(k=>number(metrics[k],true,0,100));['totalRadiatedPowerW','delayMs'].forEach(k=>number(metrics[k],true));array(v.regions);
  if(v.terrain!=null){const t=object(v.terrain);if(typeof t.sourceSha256!=='string'||!/^[0-9a-f]{64}$/.test(t.sourceSha256))invalid('terrain hash');text(t.source);const b=array(t.bounds);if(b.length!==4)invalid('terrain bounds');b.forEach((x,i)=>number(x,false,i%2?-90:-180,i%2?90:180));if(Number(b[0])>=Number(b[2])||Number(b[1])>=Number(b[3]))invalid('terrain extent');}
  if(v.workflow!==undefined){
    const flow=object(v.workflow),configuration=object(flow.configuration),deployment=array(configuration.deployment);unique(deployment,'stationId');
    for(const value of deployment){const d=object(value);if(!nodeIds.has(d.stationId))invalid('deployment station');if(d.plannedCoordinate!==undefined){const c=array(d.plannedCoordinate);if(c.length!==2)invalid('deployment coordinate');number(c[0],false,-180,180);number(c[1],false,-90,90);}}
  }
  if(v.terrainNotice!==undefined)text(v.terrainNotice);
  return value as PlanVersion;
}
export function readDiagnosisSources(value:unknown):DiagnosisReadSources{const v=object(value);text(v.error,true);const rows=array(v.plans);unique(rows);for(const x of rows){const r=object(x);['id','taskId','name','version','preset','snapshotId'].forEach(k=>id(r[k]));flag(r.canCreate);text(r.unavailableReason,true);if(r.canCreate&&r.unavailableReason!==null)invalid('source availability');}return value as DiagnosisReadSources;}
export function readDiagnosisContext(value:unknown):DiagnosisContext{const v=object(value);id(v.revision);text(v.error,true);if(v.dataOrigin!=='SAMPLE')invalid('dataOrigin');const c=object(v.capabilities);if(c.demoControls!==false||c.twoStep!==true)invalid('capabilities');readDiagnosisSources(v.sources);array(v.symptoms).forEach(x=>{const r=object(x);id(r.id);text(r.label);if(r.objectTypes!==undefined){strings(r.objectTypes,true);const types=array(r.objectTypes);if(!types.length)invalid('symptom object types');types.forEach(t=>enumValue(t,['NODE','DEVICE','LINK']));}});strings(v.interferenceIds,true);text(v.latestRunId,true);if(array(v.presets).length||array(v.legacy).length)invalid('unexpected demo records');return value as DiagnosisContext;}
export function readDiagnosisVersion(value:unknown,expected?:{scenarioId:string;versionId:string}):DiagnosisVersionDetail{const v=object(value);['id','scenarioId','planId','name','savedAt'].forEach(k=>id(v[k]));number(v.version,false,1);text(v.description);array(v.faults).forEach(fault);const n=readDiagnosisNetwork(v.network);if(n.id!==v.planId||expected&&(v.id!==expected.versionId||v.scenarioId!==expected.scenarioId))invalid('version ownership');flag(v.scenarioArchived);return value as DiagnosisVersionDetail;}
export function readDiagnosisReceipt(value:unknown):DiagnosisReceipt{const v=object(value);id(v.objectId);id(v.revision);if(!/^SR5-[1-9][0-9]*$/.test(v.revision as string))invalid('revision');flag(v.changed);strings(v.entityIds);const ids=array(v.entityIds);if(!ids.length||ids[0]!==v.objectId)invalid('receipt identity');return value as DiagnosisReceipt;}
function source(value:unknown){const v=object(value);enumValue(v.state,['CURRENT','HISTORICAL','UNKNOWN']);strings(v.reasons);}
export function readDiagnosisProgress(value:unknown,expectedId:string):DiagnosisProgress{const v=object(value);if(v.id!==expectedId||v.dataOrigin!=='SAMPLE')invalid('progress identity');enumValue(v.state,['PENDING','RUNNING','SUCCESS','FAILED','CANCELLED']);number(v.progress,false,0,100);flag(v.diagnosisReady);flag(v.impactReady);if(v.impactReady&&!v.diagnosisReady||v.state==='SUCCESS'&&!v.impactReady)invalid('stage state');text(v.error,true);id(v.resultVersion);source(v.source);array(v.phases).forEach(p=>{const r=object(p);text(r.name);enumValue(r.state,['waiting','running','done']);});return value as DiagnosisProgress;}
export function readDiagnosisDetail(value:unknown,expectedId:string):DiagnosisReadView{const v=object(value),run=object(v.run),scene=object(run.scenario);if(run.id!==expectedId)invalid('run identity');text(run.diagnoseTaskId,true);text(run.impactTaskId,true);number(run.startedAt);number(run.cancelledAt,true);const version=readDiagnosisVersion({...scene,scenarioArchived:false});if(version.network.id!==version.planId)invalid('run source');source(v.source);enumValue(v.state,['PENDING','RUNNING','SUCCESS','FAILED','CANCELLED']);number(v.progress,false,0,100);flag(v.diagnosisReady);flag(v.impactReady);text(v.error,true);array(v.phases);if(v.dataOrigin!=='SAMPLE')invalid('origin');return value as DiagnosisReadView;}
export function readDiagnosisResult(value:unknown,network?:PlanVersion,faults?:FaultInput[]):DiagnosisResult{
  const v=object(value);enumValue(v.fusionMode,['TWO_WAY_DEGRADED','THREE_WAY']);text(v.disabledReason);strings(v.notes);
  const conclusions=array(v.conclusions);for(const x of conclusions){const c=object(x);if(c.fault!==null){fault(c.fault);if(faults&&!faults.some(f=>f.objectType===object(c.fault).objectType&&f.objectId===object(c.fault).objectId))invalid('conclusion fault');}text(c.label);text(c.faultType);text(c.rootCause);text(c.component,true);flag(c.needManualReview,true);number(c.confidence,false,0,1);strings(c.chain);array(c.candidates).forEach(x=>{const r=object(x);text(r.faultType);number(r.confidence,false,0,1);});for(const x of array(c.branches)){const b=object(x);enumValue(b.source,['RULE','KG','ML']);text(b.conclusion);['confidence','weight','contribution'].forEach(k=>number(b[k],true,0,1));text(b.disabledReason,true);array(b.evidence).forEach(x=>{const r=object(x);text(r.label);text(r.value);});}}
  const nodeIds=new Set(network?.stationIds),linkIds=new Set(network?.links.map(l=>l.id));
  for(const x of array(v.nodes)){const n=object(x);id(n.nodeId);if(network&&!nodeIds.has(n.nodeId as string))invalid('impact node');enumValue(n.affectType,['DIRECT','INDIRECT'],true);enumValue(n.level,['SEVERE','MODERATE','MINOR'],true);enumValue(n.state,['INTERRUPTED','DEGRADED','NORMAL'],true);text(n.reason);strings(n.detourRoute);}
  for(const x of array(v.links)){const l=object(x);id(l.linkId);if(network&&!linkIds.has(l.linkId as string))invalid('impact link');enumValue(l.level,['SEVERE','MODERATE','MINOR'],true);enumValue(l.state,['INTERRUPTED','DEGRADED','NORMAL'],true);text(l.faultKey,true);number(l.bandwidthLossKbps,true);flag(l.isBackbone,true);text(l.reason);}
  if(array(v.regions).length)invalid('unexpected region geometry');
  if(v.summary!==null){const s=object(v.summary);['affectedNodeCount','directCount','indirectCount','interruptedNodeCount','degradedNodeCount','affectedLinkCount','totalBandwidthLossKbps'].forEach(k=>number(s[k]));strings(s.affectedDemandIds,true);if(s.affectedNodeCount!==array(v.nodes).length||s.affectedLinkCount!==array(v.links).length)invalid('summary counts');}
  for(const x of array(v.suggestions)){const s=object(x);number(s.priority,false,1);text(s.action);text(s.applicability);['steps','spares','tools','tripleIds'].forEach(k=>strings(s[k]));number(s.estimatedTimeMin,true);array(s.similarCases).forEach(x=>{const r=object(x);id(r.id);text(r.solution);number(r.similarity,true,0,1);});}
  if(network&&faults)assertPropagationPaths(v.propagationPaths,network,faults);
  return value as DiagnosisResult;
}
export function readDiagnosisReport(value:unknown,expectedId:string):DiagnosisRecord {
  const v=object(value);
  if(v.id!==expectedId||v.legacy!==false||v.dataOrigin!=='SAMPLE')invalid('report identity');
  ['scenarioId','scenarioVersion','name'].forEach(k=>id(v[k]));text(v.description);
  for(const key of ['startedAt','completedAt']){text(v[key],true);if(v[key]!==null&&!Number.isFinite(Date.parse(v[key] as string)))invalid('report time');}
  id(v.diagnoseTaskId);id(v.impactTaskId);
  const n=readDiagnosisNetwork(v.network),faults=array(v.faults).map(fault);
  const nodeIds=new Set(n.stationIds),deviceIds=new Set(n.inputSnapshot.devices.map(d=>d.id)),linkIds=new Set(n.links.map(l=>l.id));
  for(const f of faults)if(!(f.objectType==='NODE'?nodeIds:f.objectType==='DEVICE'?deviceIds:linkIds).has(f.objectId))invalid('report fault ownership');
  readDiagnosisResult(v.result,n,faults);source(v.source);return value as DiagnosisRecord;
}
// 属性顺序不影响冻结身份；来源有效性可随资源变化，但结果不能串版。
const signature=(value:unknown):string=>Array.isArray(value)?'['+value.map(signature).join(',')+']':value&&typeof value==='object'?'{'+Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>JSON.stringify(key)+':'+signature(item)).join(',')+'}':JSON.stringify(value)??'undefined';
export function assertDiagnosisReportIdentity(actual:DiagnosisRecord,expected:DiagnosisRecord) {
  const frozen=(record:DiagnosisRecord)=>({id:record.id,scenarioId:record.scenarioId,scenarioVersion:record.scenarioVersion,diagnoseTaskId:record.diagnoseTaskId,impactTaskId:record.impactTaskId,network:record.network,faults:record.faults,result:record.result,dataOrigin:record.dataOrigin});
  if(signature(frozen(actual))!==signature(frozen(expected)))throw new ApiError('报告与当前冻结诊断记录不一致，请重新读取后导出','DIAGNOSIS_REPORT_MISMATCH');
}

export function readDiagnosisPage<T extends DiagnosisScenarioSummary|DiagnosisRunSummary>(value:unknown,kind:'scenarios'|'history',expected:{pageNum:number;pageSize:number}):PageResult<T>{const v=object(value);if(v.pageNum!==expected.pageNum||v.pageSize!==expected.pageSize)invalid('page');number(v.total);const items=array(v.items);unique(items);if(items.length>expected.pageSize)invalid('page size');for(const x of items){const r=object(x);if(kind==='history'){text(r.name);number(r.startedAt);number(r.scenarioVersion,false,1);if(r.dataOrigin!=='SAMPLE')invalid('history origin');}else{flag(r.archived);const versions=array(r.versions);unique(versions);versions.forEach(x=>{const t=object(x);if(t.scenarioId!==r.id)invalid('scenario version');['id','name','planId','savedAt'].forEach(k=>id(t[k]));number(t.version,false,1);number(t.faultCount);});}}return value as PageResult<T>;}
