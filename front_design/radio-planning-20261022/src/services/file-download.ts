import type { ResourceFile } from '../types/resource-edit';

// 只处理文件字节副本；权限、请求归属及错误反馈由调用入口负责。
export function downloadFile(file: ResourceFile, revokeDelayMs: number): void {
  const url = URL.createObjectURL(new Blob([new Uint8Array(file.bytes)], { type: file.mime })),
    a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  // 点击成功后按入口原有延迟回收，同步异常仍交原调用点处理。
  setTimeout(() => URL.revokeObjectURL(url), revokeDelayMs);
}

const diagnosisTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  json: 'application/json',
  html: 'text/html',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  png: 'image/png',
} as const;

type DiagnosisFormat = keyof typeof diagnosisTypes;
type SaveTarget = { name: string; createWritable(): Promise<FileSystemWritableFileStream> };
type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<SaveTarget>;

export async function chooseDiagnosisSave(format: DiagnosisFormat, title: string): Promise<SaveTarget | 'browser' | null> {
  if (typeof window === 'undefined') return 'browser';
  const browser = window as Window & { showSaveFilePicker?: SavePicker };
  if (!browser.showSaveFilePicker) return 'browser';
  const baseName = title.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').trim().slice(0, 90) || '故障诊断';
  try {
    return await browser.showSaveFilePicker({
      suggestedName: baseName + '.' + format,
      types: [{ description: format.toUpperCase(), accept: { [diagnosisTypes[format]]: ['.' + format] } }],
    });
  } catch (reason) {
    if (reason instanceof DOMException) {
      if (reason.name === 'AbortError') return null;
      if (reason.name === 'SecurityError' || reason.name === 'NotSupportedError') return 'browser';
    }
    throw reason;
  }
}

export async function writeChosenFile(target: SaveTarget, file: ResourceFile): Promise<void> {
  const writer = await target.createWritable();
  try {
    await writer.write(new Uint8Array(file.bytes));
    await writer.close();
  } catch (reason) {
    await writer.abort().catch(() => {});
    throw reason;
  }
}
