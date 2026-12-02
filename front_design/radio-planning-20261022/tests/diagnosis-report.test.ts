import { interferenceFixture } from './helpers/interference';
import { networkDiagnosisPresets } from '../src/services/diagnosis-catalog';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
// 仅显式指定当前输出目录时保存自检样件。
const outputDir=process.env.FRONTEND_CHECK_OUTPUT_DIR;
import JSZip from 'jszip';
import { createMockService } from '../src/services/mock';
import { createDiagnosisExport } from '../src/reports/diagnosis-export';
import { diagnosisReportSections, diagnosisFaultLabel, diagnosisLabel } from '../src/reports/diagnosis-report';
import { diagnosisFigureSvg } from '../src/reports/diagnosis-figure';
import { diagnosisPresets, diagnosisDemoResult } from '../src/mocks/diagnosis-presets';
import { diagnosisPresetResult } from '../src/mocks/diagnosis-result-presets';
import { planningPresets } from '../src/mocks/planning-presets';
import { TestStorage } from './helpers/storage';

afterEach(() => vi.restoreAllMocks());
it('故障未知与来源未知采用独立文案，报告保持原始结果',async()=>{
  expect(diagnosisFaultLabel('UNKNOWN')).toBe('未识别故障类型');expect(diagnosisLabel('UNKNOWN')).toBe('有效性无法核实');
  const record=await sample();record.result.conclusions[0].faultType='UNKNOWN';
  const before=JSON.stringify(record),sections=diagnosisReportSections(record);
  expect(sections.some(section=>section.rows.some(row=>row[0]==='融合类型'&&row[1]==='未识别故障类型'))).toBe(true);
  expect(JSON.stringify(record)).toBe(before);
});
const samplePng = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5m8AAAAASUVORK5CYII=','base64'));
it('当前结果缺项提示不误称历史结果，也不从备用路由推断传播路径', async () => {
  const record = await sample(); record.faults = []; delete record.result.propagationPaths; record.result.summary = null;
  const original = JSON.stringify(record), sections = diagnosisReportSections(record);
  expect(sections.find(row => row.title === '故障输入')!.text).toEqual(['此记录未提供完整故障输入。']);
  expect(sections.find(row => row.title === '故障传播路径 · 全场景')!.text).toEqual(['此结果未提供传播路径，不从备用路由推断。']);
  expect(sections.find(row => row.title === '影响统计')!.text).toEqual(['此结果未提供结构化统计，不按清单自行补算。']);
  expect(JSON.stringify(record)).toBe(original);
});
it('报告分路使用中文依据摘要，JSON与冻结原文保留原编码和完整字段', async () => {
  const record = await sample(), branch = record.result.conclusions[0].branches[0];
  branch.conclusion = 'LINK_DOWN';
  branch.evidence = [{ label: 'match_kind', value: 'PARTIAL_MISSING_INPUT' },
    { label: 'candidate_rankings', value: JSON.stringify([{ case_id: 'FC-1', fault_type: 'LINK_DOWN', score: 0.9 }]) }];
  const original = JSON.stringify(record), section = diagnosisReportSections(record).find(row => row.title.startsWith('分路依据'))!;
  const text = section.rows.flat().join('\n');
  expect(text).toContain('链路中断'); expect(text).toContain('匹配方式：输入缺失下的部分匹配');
  expect(text).toContain('候选案例排序'); expect(text).toContain('案例编号：FC-1'); expect(text).not.toContain('candidate_rankings');
  expect(section.rows[0][1]).toContain('\n'); expect(section.rows[0][1]).not.toContain('\\n');
  const file = await createDiagnosisExport(record, 'json');
  expect(JSON.parse(new TextDecoder().decode(file.bytes)).result.conclusions[0].branches[0].evidence).toEqual(branch.evidence);
  expect(JSON.stringify(record)).toBe(original);
});
async function sample(id = 'balanced:multiple') {
  const old = await createMockService(() => new TestStorage()).getDiagnosisReport('DG-HW');
  const preset = diagnosisPresets.find(p => p.id === id)!; const network = planningPresets[0];
  return {...old,id:'DG-REPORT-CHECK',legacy:false,name:'中文多故障报告自检',scenarioId:'CHECK-SCENE',scenarioVersion:'2',faults:structuredClone(preset.faults),
    network:{...old.network,id:'CHECK-NETWORK',inputSnapshot:structuredClone(network.baseline),links:structuredClone(network.result!.links)},result:diagnosisDemoResult(preset.result,true)};
}
// 生成真实字节并检查内容；PDF 渲染和 DOCX 查看器验收另行记录。
describe('诊断报告三格式', () => {
  it.each([['SAMPLE','示例数据'],['BUSINESS','业务数据'],[undefined,'来源未知']] as const)('记录来源 %s 在各格式保持为 %s',async(origin,label)=>{
    const record=await sample();record.dataOrigin=origin;const before=JSON.stringify(record);
    const rows=diagnosisReportSections(record);expect(rows[0].rows).toContainEqual(['数据来源',label]);
    expect(rows.find(section=>section.title==='影响统计')!.headers).toEqual(['指标','分析结果']);
    expect(diagnosisFigureSvg(record)).toContain(label);
    const json=JSON.parse(new TextDecoder().decode((await createDiagnosisExport(record,'json')).bytes));expect(json.dataOrigin).toBe(origin ?? 'UNKNOWN');
    const zip=await JSZip.loadAsync((await createDiagnosisExport(record,'docx',{figurePng:samplePng})).bytes);
    expect(await zip.file('word/document.xml')!.async('string')).toContain(label);
    expect(await zip.file('word/footer1.xml')!.async('string')).toContain(label);
    // 检查 PDF 页眉页脚定义；下方既有用例继续验证真实 PDF 字节与字体。
    const pdfMake=(await import('pdfmake/build/pdfmake')).default;
    const create=vi.spyOn(pdfMake,'createPdf').mockReturnValue({getBuffer:async()=>Buffer.from('%PDF-source-check')} as ReturnType<typeof pdfMake.createPdf>);
    await createDiagnosisExport(record,'pdf',{fontBytes:new Uint8Array([1]),figurePng:samplePng});
    const definition=create.mock.calls[0][0];expect(JSON.stringify(definition.header)).toContain('故障诊断报告');
    expect((definition.footer as (page:number,total:number)=>unknown)(1,2)).toMatchObject({text:`${label} · 1 / 2`});
    expect(JSON.stringify(record)).toBe(before);
  });
  it('三路教学的 JSON、DOCX 与示意图保留独立传播方向及贡献字段',async()=>{
    const record=await sample('balanced:hardware');record.result=diagnosisPresetResult(diagnosisPresets[0],'diagnosis-demo-2','three-way');
    const json=JSON.parse(new TextDecoder().decode((await createDiagnosisExport(record,'json')).bytes));
    expect(json.result.fusionMode).toBe('THREE_WAY');expect(json.result.conclusions[0].branches[2]).toMatchObject({weight:0.25,contribution:0.234});
    const file=await createDiagnosisExport(record,'docx',{figurePng:samplePng}),zip=await JSZip.loadAsync(file.bytes),xml=await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('故障传播路径');expect(xml).toContain('节点 1 相关业务间接受影响');
    const svg=diagnosisFigureSvg(record);expect(svg).toContain('data-propagation="balanced:hardware:path:1"');expect(svg).toContain('marker-end="url(#propagation-arrow)"');
  });
  it('统一模型保留缺失值、人工研判和历史来源，不把 null 变成 0', async () => {
    const record = await sample(); const serialized = JSON.stringify(diagnosisReportSections(record));
    expect(serialized).toContain('52.0%'); expect(serialized).toContain('需要'); expect(serialized).toContain('未提供'); expect(serialized).toContain(record.network.name); expect(serialized).not.toContain(record.network.id);
    const legacy = await createMockService(() => new TestStorage()).getDiagnosisReport('DG-HW');
    expect(JSON.stringify(diagnosisReportSections(legacy))).toContain('不按清单自行补算');
  });
  it('JSON 保留完整冻结数据和单位，修改返回值不改变原记录', async () => {
    const record = await sample(); const file = await createDiagnosisExport(record,'json',{exportedAt:'2026-10-03T10:00:00Z'}); const parsed = JSON.parse(new TextDecoder().decode(file.bytes));
    expect(parsed.network).toEqual(record.network); expect(parsed.result).toEqual(record.result); expect(parsed.schemaVersion).toBe(1); expect(parsed.exportedAt).toBe('2026-10-03T10:00:00Z');
    parsed.network.name = '后续修改'; expect(record.network.name).not.toBe('后续修改');
  });
  it('DOCX 为真实 OOXML，正文可编辑，包含图片和重复表头', async () => {
    const record = await sample();
    // 固定结构验证样本，不读取工作区残留的渲染图片。
    const figurePng = samplePng;
    const file = await createDiagnosisExport(record,'docx',{figurePng,exportedAt:'2026-10-03T10:00:00Z'}); const zip = await JSZip.loadAsync(file.bytes); const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain(record.name); expect(xml).toContain(record.network.name); expect(xml).not.toContain(record.network.id); expect(xml).toContain('w:tblHeader'); expect(xml).toContain('需要'); expect(Object.keys(zip.files).some(name => name.startsWith('word/media/'))).toBe(true);
    if (outputDir) {
      await mkdir(outputDir,{recursive:true}); await writeFile(outputDir+'/diagnosis-report.docx',file.bytes); await writeFile(outputDir+'/figure.svg',diagnosisFigureSvg(record),'utf8');
    }
  });
  it('PDF 包含真实字体、分页和可选正文，输出长文本及历史样件', async () => {
    const fontBytes = new Uint8Array(await readFile('public/fonts/NotoSansCJKsc-Regular.otf'));
    if (outputDir) await mkdir(outputDir,{recursive:true});
    for (const [name,record] of [['multiple',await sample()],['single',await sample('balanced:hardware')],['legacy',await createMockService(() => new TestStorage()).getDiagnosisReport('DG-HW')]] as const) {
      if (name === 'multiple') record.result.notes.push('长文本换行与分页检查。'.repeat(80));
      const file = await createDiagnosisExport(record,'pdf',{fontBytes,exportedAt:'2026-10-03T10:00:00Z'});
      expect(new TextDecoder().decode(file.bytes.slice(0,8))).toContain('%PDF-'); expect(file.bytes.byteLength).toBeGreaterThan(10000);
      if (outputDir) await writeFile(outputDir+'/'+name+'.pdf',file.bytes);
    }
  },30000);
  it('字体加载失败明确拒绝，不伪装成功文件', async () => {
    vi.spyOn(globalThis,'fetch').mockResolvedValue(new Response('',{status:503}));
    await expect(createDiagnosisExport(await sample(),'pdf')).rejects.toThrow('字体加载失败');
  });
  it('图中全部文本转义，不把场景名称当成 SVG 指令', async () => {
    const record = await sample(); record.name = '<script>&测试'; const svg = diagnosisFigureSvg(record);
    expect(svg).toContain('&lt;script&gt;&amp;测试'); expect(svg).not.toContain('<script>'); expect(svg).toContain('LINK-A'); expect(svg).toContain(record.network.name); expect(svg).not.toContain(record.network.id);
  });
});

it('抗干扰报告保留分析来源及部署坐标，示意图按新点位定位', { timeout: 20000 }, async () => {
  const s=await interferenceFixture(),run=await s.submit();s.advance();const adopted=await s.adopt(run.view.run.analysisId,'NODE_REDEPLOY');
  const plan=(await s.confirm(adopted.plan.id)).plan,preset=networkDiagnosisPresets(plan)[0];
  const saved=await s.diagnosis.saveDiagnosisScenario({baseRevision:'initial',requestId:'scenario',scenarioId:null,draft:{name:'重部署诊断',description:'',planId:plan.id,faults:preset.faults}});
  const task=await s.diagnosis.submitDiagnosis({baseRevision:saved.revision,requestId:'diagnose',scenarioVersionId:saved.scenarios[0].versions[0].id,demo:'normal'});s.advance();
  const record=await s.diagnosis.getDiagnosisReport(task.view.run.id);
  const sections=JSON.stringify(diagnosisReportSections(record));
  expect(sections).toContain('干扰源08'); expect(sections).not.toContain(run.view.run.analysisId); expect(sections).toContain('114.31, 37.26');
  const original=structuredClone(record);delete original.network.workflow!.configuration.deployment.find(row=>row.stationId==='ND-0004')!.plannedCoordinate;
  expect(diagnosisFigureSvg(record)).not.toBe(diagnosisFigureSvg(original));
  const file=await createDiagnosisExport(record,'json');
  expect(JSON.parse(new TextDecoder().decode(file.bytes)).network).toEqual(plan);
  if(outputDir){await mkdir(outputDir,{recursive:true});await writeFile(outputDir+'/interference-diagnosis.json',file.bytes);await writeFile(outputDir+'/interference-diagnosis.svg',diagnosisFigureSvg(record),'utf8');}
});

it('HTML 报告复用冻结数据并转义用户文本', async () => {
  const record = await sample();
  record.name = '<script>unsafe</script>';
  const exported = await createDiagnosisExport(record, 'html');
  const html = new TextDecoder().decode(exported.bytes);
  expect(exported.mime).toContain('text/html');
  expect(html).toContain('&lt;script&gt;unsafe&lt;/script&gt;');
  expect(html).not.toContain('<script>unsafe</script>');
  expect(html).toContain('影响统计');
  expect(html).toContain('<svg');
});

it('取消另存为不回落默认下载，受限的嵌入环境才使用浏览器下载', async () => {
  const { chooseDiagnosisSave } = await import('../src/services/file-download');
  const picker = vi.fn()
    .mockRejectedValueOnce(new DOMException('取消', 'AbortError'))
    .mockRejectedValueOnce(new DOMException('嵌入限制', 'SecurityError'));
  vi.stubGlobal('window', { showSaveFilePicker: picker });
  try {
    const first = chooseDiagnosisSave('pdf', '方案报告');
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: '方案报告.pdf' }));
    await expect(first).resolves.toBeNull();
    await expect(chooseDiagnosisSave('html', '方案报告')).resolves.toBe('browser');
  } finally {
    vi.unstubAllGlobals();
  }
});
