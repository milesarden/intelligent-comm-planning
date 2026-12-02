<template>
  <div
    role="slider"
    class="app-range-slider"
    :tabindex="disabled ? -1 : 0"
    :aria-label="label"
    aria-valuemin="0"
    aria-valuemax="100"
    :aria-valuenow="Math.round(modelValue * 100)"
    :aria-valuetext="Math.round(modelValue * 100) + '%'"
    :aria-disabled="disabled"
    :style="{ '--range-percent': modelValue * 100 + '%' }"
    @pointerdown="begin"
    @pointermove="move"
    @pointerup="end"
    @pointercancel="finish"
    @pointerleave="leave"
    @lostpointercapture="finish"
    @keydown="keyboard"
  >
    <div ref="track" class="range-track" aria-hidden="true"><span class="range-fill" /><span class="range-thumb" /></div>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';

const props = withDefaults(defineProps<{ modelValue: number; label: string; step?: number; disabled?: boolean }>(), { step: 0.01 });
const emit = defineEmits<{ 'update:modelValue': [value: number] }>();
const track = ref<HTMLElement>();
let pointer: number | undefined;
let frame: number | undefined;
let pending: number | undefined;

function snap(value: number) {
  return Math.min(1, Math.max(0, Number((Math.round(value / props.step) * props.step).toFixed(4))));
}
function sample(event: PointerEvent) {
  const bounds = track.value?.getBoundingClientRect();
  if (bounds?.width) pending = snap((event.clientX - bounds.left) / bounds.width);
}
function flush() {
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
  if (!props.disabled && pending !== undefined && pending !== props.modelValue) emit('update:modelValue', pending);
  pending = undefined;
}
function begin(event: PointerEvent) {
  if (props.disabled || event.button !== 0 || pointer !== undefined) return;
  const host = event.currentTarget as HTMLElement;
  event.preventDefault();
  event.stopPropagation();
  host.focus({ preventScroll: true });
  try { host.setPointerCapture(event.pointerId); }
  catch { /* Some embedded Chromium builds deny capture; in-track drag still works. */ }
  pointer = event.pointerId;
  sample(event);
  flush();
}
function move(event: PointerEvent) {
  if (pointer !== event.pointerId) return;
  sample(event);
  if (frame === undefined) frame = requestAnimationFrame(flush);
}
function finish(event: PointerEvent) {
  if (pointer !== event.pointerId) return;
  pointer = undefined;
  flush();
}
function leave(event: PointerEvent) {
  const host = event.currentTarget as HTMLElement;
  if (!host.hasPointerCapture?.(event.pointerId)) finish(event);
}
function end(event: PointerEvent) {
  if (pointer !== event.pointerId) return;
  sample(event);
  finish(event);
}
function keyboard(event: KeyboardEvent) {
  if (props.disabled) return;
  const changes: Record<string, number> = {
    ArrowLeft: -props.step, ArrowDown: -props.step, ArrowRight: props.step, ArrowUp: props.step,
    PageDown: -props.step * 10, PageUp: props.step * 10,
    Home: -props.modelValue, End: 1 - props.modelValue,
  };
  if (!Object.hasOwn(changes, event.key)) return;
  event.preventDefault();
  emit('update:modelValue', snap(props.modelValue + changes[event.key]));
}
function clear() {
  pointer = undefined;
  pending = undefined;
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = undefined;
}
watch(() => props.disabled, disabled => { if (disabled) clear(); });
onBeforeUnmount(clear);
</script>

<style scoped>
.app-range-slider{display:flex;align-items:center;min-height:24px;padding:0 7px;width:100%;min-width:0;box-sizing:border-box;touch-action:none;user-select:none;cursor:pointer}
.app-range-slider:focus-visible{outline:2px solid var(--primary,#3478df);outline-offset:2px;border-radius:5px}
.app-range-slider[aria-disabled=true]{opacity:.45;cursor:default}
.range-track{position:relative;width:100%;height:4px;border-radius:4px;background:var(--line,#667d97);pointer-events:none}
.range-fill{position:absolute;inset:0 auto 0 0;width:var(--range-percent);border-radius:inherit;background:#4387ed}
.range-thumb{position:absolute;top:50%;left:var(--range-percent);width:14px;height:14px;transform:translate(-50%,-50%);border:2px solid #fff;border-radius:50%;background:#276bd2;box-shadow:0 0 0 1px #276bd2}
</style>
