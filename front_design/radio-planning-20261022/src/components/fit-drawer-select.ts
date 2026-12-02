import { onMounted, shallowRef, useId } from 'vue';

// 弹层挂载到抽屉根，留在焦点陷阱内，同时脱离会裁切弹层的内容滚动区。
export function useDrawerSelect(root: () => HTMLElement | undefined, enabled: () => boolean) {
  const drawer = shallowRef<HTMLElement>();
  const id = useId();
  const overlayProps = {
    'data-drawer-select': id,
    ...(enabled() && { style: { transitionDuration: '0s' } }),
  };
  onMounted(() => {
    if (enabled()) drawer.value = root()?.closest<HTMLElement>('.p-drawer') ?? undefined;
  });

  function align() {
    const anchor = root(), panel = drawer.value;
    const overlay = panel?.querySelector<HTMLElement>(`[data-drawer-select="${id}"]`);
    const list = overlay?.querySelector<HTMLElement>('.p-select-list-container, .p-multiselect-list-container');
    if (!anchor || !panel || !overlay || !list) return;
    const bounds = panel.getBoundingClientRect(), trigger = anchor.getBoundingClientRect();
    const origin = overlay.offsetParent?.getBoundingClientRect() ?? bounds;
    const top = Math.max(0, bounds.top) + 4;
    const bottom = Math.min(window.innerHeight, bounds.bottom) - 4;
    const above = trigger.top - top - 4;
    const below = bottom - trigger.bottom - 4;
    const flip = below < overlay.offsetHeight && above > below;
    const chrome = overlay.offsetHeight - list.offsetHeight;
    list.style.maxHeight = Math.max(24, Math.min(260, (flip ? above : below) - chrome)) + 'px';
    overlay.style.maxWidth = Math.max(100, bounds.width - 12) + 'px';
    const left = Math.max(bounds.left + 6, Math.min(trigger.left, bounds.right - overlay.offsetWidth - 6));
    overlay.style.insetInlineStart = 'auto';
    overlay.style.left = left - origin.left + 'px';
    overlay.style.top = (flip ? trigger.top - overlay.offsetHeight - 4 : trigger.bottom + 4) - origin.top + 'px';
    overlay.querySelector<HTMLInputElement>('input[type="text"]')?.focus({ preventScroll: true });
  }

  return { drawer, align, overlayProps };
}
