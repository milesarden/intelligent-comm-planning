import type { KnowledgeGraph } from '../types/knowledge';
import { knowledgeEntityName, knowledgeRelationName } from '../services/knowledge-display';
import { knowledgeIcon, knowledgeMedia } from '../config/knowledge-media';

const categories=['设备知识','网络态势知识','故障运维知识'];
export interface KnowledgeGraphViewport { width:number; height:number }
export type KnowledgeGraphTheme = 'dark' | 'light';
export function knowledgeGraphPalette(theme: KnowledgeGraphTheme = 'dark') {
  return theme === 'light'
    ? { label: '#263e59', labelBackground: '#ffffff', active: '#2563eb', matched: '#b7791f',
        border: '#829bb3', edge: '#6f89a5', edgeLabel: '#4b6480', tooltipBackground: '#ffffff',
        tooltipBorder: '#cbd5e1', tooltipText: '#24354b' }
    : { label: '#def0ff', labelBackground: '#102439', active: '#eef9ff', matched: '#f0ce79',
        border: '#416883', edge: '#537f9e', edgeLabel: '#96b9d5', tooltipBackground: '#102439',
        tooltipBorder: '#416883', tooltipText: '#def0ff' };
}
// 只计算显示位置、标签和样式，不推导业务关系或状态。
export function knowledgeGraphModel(graph:KnowledgeGraph,selectedId:string,_typeIds:string[],relationNames:Record<string,string>,matchedIds:readonly string[] = [],viewport?:KnowledgeGraphViewport,availableMedia?:ReadonlySet<string>,theme:KnowledgeGraphTheme='dark', zoom=1) {
  const palette = knowledgeGraphPalette(theme);
  const selected=graph.entities.find(e=>e.id===selectedId);
  const matches=new Set(matchedIds);
  const others=graph.entities.filter(e=>e.id!==selected?.id);
  const dense=graph.entities.length>32;
  const visibleCategories=categories.filter(category=>graph.entities.some(e=>e.category===category));
  // 分类分区按两列排列，避免三类全部横排时压缩成一条窄带。
  const groups=visibleCategories.map(category=>graph.entities.filter(e=>e.category===category));
  const columns=groups.map(group=>Math.ceil(Math.sqrt(group.length)));
  const width=Math.max(0,...columns.map(count=>(count-1)*130))+210;
  const height=Math.max(0,...groups.map((group,i)=>(Math.ceil(group.length/columns[i])-1)*130))+200;
  const style=(type:string)=>knowledgeIcon(type);
  const nodes=graph.entities.map(e=>{
    const displayName=knowledgeEntityName(e);
    const index=others.findIndex(n=>n.id===e.id),ring=Math.floor(index/12),count=Math.min(12,others.length-ring*12),angle=(index%12)/Math.max(count,1)*Math.PI*2;
    const active=e.id===selectedId;
    const photo=knowledgeMedia(e),photoLoaded=photo&&(!availableMedia||availableMedia.has(photo.url));
    // 明确点选优先于命中高亮；概览仍保留分类颜色与实体形状。
    const matched=!selected&&matches.has(e.id);
    const full = active || graph.entities.length <= 20 || (matched && matches.size <= 12) || zoom >= 1.8;
    const limit = zoom >= 1.3 ? 16 : 8;
    const chars = [...displayName];
    const caption = full ? (displayName.match(/.{1,14}/gu)?.join('\n') ?? displayName)
      : chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : displayName;
    const category=visibleCategories.indexOf(e.category),group=groups[category],local=group.findIndex(n=>n.id===e.id),countColumns=columns[category];
    const offsetX=category===2?width/2:(category%2)*width;
    const x=selected?(active?450:450+Math.cos(angle)*(180+ring*105)):offsetX+100+(local%countColumns)*130;
    const y=selected?(active?300:300+Math.sin(angle)*(160+ring*85)):100+Math.floor(category/2)*height+Math.floor(local/countColumns)*130;
    return {id:e.id,name:displayName,x,y,symbol:'image://'+(photoLoaded?photo.url:style(e.type).url),symbolKeepAspect:true,symbolSize:active?76:matched?58:48,category:categories.indexOf(e.category),itemStyle:{color:style(e.type).color,opacity:(selected&&!active)||(!selected&&matches.size>0&&!matched)?0.55:1,borderWidth:active||matched?3:1,borderColor:active?palette.active:matched?palette.matched:palette.border,shadowBlur:active?14:matched?10:0,shadowColor:active?palette.active:matched?palette.matched:'transparent'},label:{show:!dense||full||zoom>=1.3,position:'bottom',color:palette.label,fontSize:full?12:11,formatter:caption},emphasis:{label:{show:true,formatter:displayName,color:palette.label,backgroundColor:palette.labelBackground,padding:5}}};
  });
  const legend=visibleCategories.map(name=>({name,items:[...new Set(graph.entities.filter(e=>e.category===name).map(e=>e.type))].map(type=>({type,...style(type)}))}));
  // 图坐标随画布缩放，符号以像素绘制；限制最近邻占比以留出关系线通道。
  if(viewport&&Number.isFinite(viewport.width)&&Number.isFinite(viewport.height)&&viewport.width>0&&viewport.height>0&&nodes.length>1) {
    const spanX=Math.max(...nodes.map(node=>node.x))-Math.min(...nodes.map(node=>node.x));
    const spanY=Math.max(...nodes.map(node=>node.y))-Math.min(...nodes.map(node=>node.y));
    const scale=Math.min(spanX?Math.max(1,viewport.width-40)/spanX:Infinity,spanY?Math.max(1,viewport.height-40)/spanY:Infinity);
    let nearest=Infinity;
    for(let i=0;i<nodes.length;i++) for(let j=i+1;j<nodes.length;j++) nearest=Math.min(nearest,Math.hypot(nodes[i].x-nodes[j].x,nodes[i].y-nodes[j].y));
    const size=Math.min(dense?32:48,Math.max(2,nearest*scale*0.42));
    for(const node of nodes) {
      node.symbolSize=Math.min(node.symbolSize,size*(node.id===selectedId?76/48:matches.has(node.id)&&!selected?58/48:1));
      node.itemStyle.borderWidth=Math.min(node.itemStyle.borderWidth,Math.max(1,node.symbolSize/10));
    }
  }
  // 大图即使聚焦也不常显全部关系名，悬停仍可读；完整关系保留在详情清单。
  const links=graph.relations.map(r=>({id:r.id,source:r.head,target:r.tail,value:knowledgeRelationName(r.type,relationNames[r.type]),label:{show:graph.entities.length<=12},lineStyle:{opacity:selected?(r.head===selectedId||r.tail===selectedId?0.85:0.15):matches.size?(matches.has(r.head)||matches.has(r.tail)?0.65:0.12):theme==='light'?0.65:0.45}}));
  const edgeSymbolSize=Math.min(7,Math.max(3,Math.min(...nodes.map(node=>node.symbolSize),35)/5));
  return {nodes,links,legend,edgeSymbolSize,truncated:graph.totalNodes>nodes.length||graph.totalEdges>graph.relations.length};
}
