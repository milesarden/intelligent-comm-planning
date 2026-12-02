<template>
  <Select
    ref="picker"
    :model-value="modelValue || null"
    :options="options"
    :option-label="optionLabel"
    option-value="id"
    option-disabled="disabled"
    :filter="filter"
    :filter-fields="['label', 'id']"
    filter-placeholder="输入名称或编号筛选"
    empty-filter-message="未找到匹配选项"
    :placeholder="placeholder"
    :disabled="disabled"
    :aria-label="label"
    :append-to="inDrawer ? drawer ?? 'self' : 'body'"
    :auto-filter-focus="!inDrawer"
    :pt="{ overlay: overlayProps }"
    class="app-select"
    @show="align"
    @update:model-value="emit('update:modelValue', $event ?? '')"
  />
</template>
<script setup lang="ts">
import { ref } from 'vue';
import Select from 'primevue/select';
import { uiVisibleText } from '../services/ui-copy';
import { useDrawerSelect } from './fit-drawer-select';

const props = withDefaults(defineProps<{
  modelValue: string;
  options: { id: string; label: string; disabled?: boolean }[];
  label: string;
  placeholder?: string;
  filter?: boolean;
  disabled?: boolean;
  inDrawer?: boolean;
}>(), { placeholder: '请选择' });
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const optionLabel = (option: { label: string }) => uiVisibleText(option.label);
const picker = ref<InstanceType<typeof Select> & { $el: HTMLElement }>();
const { drawer, align, overlayProps } = useDrawerSelect(() => picker.value?.$el, () => !!props.inDrawer);
</script>
<style scoped>
.app-select { min-width: 0; max-width: 100%; }
.app-select :deep(.p-select-label) { overflow: hidden; text-overflow: ellipsis; }
</style>
