// 走地图视口的原生取消事件，让 OpenLayers 完整结束指针序列和 View 交互。
export function guardMapDrag(viewport: HTMLElement, stopAnimation: () => void): () => void {
  const document = viewport.ownerDocument;
  const window = document?.defaultView;
  if (!window?.PointerEvent) return () => {};
  const tracked = new Map<number, PointerEvent>();
  const listeners = new AbortController();
  const capture = { capture: true, signal: listeners.signal };

  const cancelPointers = (mouseOnly = false) => {
    let cancelled = false;
    for (const [id, event] of tracked) {
      if (mouseOnly && event.pointerType !== 'mouse') continue;
      tracked.delete(id);
      cancelled = true;
      const target = event.target instanceof window.Node && viewport.contains(event.target)
        ? event.target : viewport;
      target.dispatchEvent(new window.PointerEvent('pointercancel', {
        pointerId: id, pointerType: event.pointerType, isPrimary: event.isPrimary,
        clientX: event.clientX, clientY: event.clientY, button: -1, buttons: 0,
        bubbles: true,
      }));
    }
    if (cancelled) stopAnimation();
  };
  viewport.addEventListener('pointerdown', (event) => {
    // 新的鼠标按下之前结束上一次丢失松手的序列，避免旧指针阻挡本次点选。
    if (event.pointerType === 'mouse' && event.button === 0) cancelPointers(true);
    tracked.set(event.pointerId, event);
  }, capture);
  const onMove = (event: PointerEvent) => {
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) cancelPointers(true);
  };
  window.addEventListener('pointermove', onMove, capture);
  viewport.addEventListener('pointerleave', onMove, capture);
  // 松手事件到达文档并由 OpenLayers 处理后再清除记录。途中被阻断则保留到下一次移动。
  window.addEventListener('pointerup', (event) => {
    if (event.target === window) cancelPointers();
    else tracked.delete(event.pointerId);
    if (event.pointerType === 'mouse' && !(event.buttons & 1)) cancelPointers(true);
  }, { signal: listeners.signal });
  window.addEventListener('pointercancel', (event) => {
    if (event.target instanceof window.Node && viewport.contains(event.target)) tracked.delete(event.pointerId);
    else cancelPointers();
  }, { signal: listeners.signal });
  window.addEventListener('blur', () => cancelPointers(), capture);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancelPointers();
  }, capture);
  return () => {
    cancelPointers();
    listeners.abort();
  };
}
