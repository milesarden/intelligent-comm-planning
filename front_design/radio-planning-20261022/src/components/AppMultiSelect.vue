<template>
  <MultiSelect
    ref="picker"
    :model-value="modelValue"
    :options="options"
    option-value="id"
    option-label="label"
    :aria-label="label"
    :disabled="disabled"
    :append-to="drawer ?? 'self'"
    :auto-filter-focus="false"
    :pt="{ overlay: overlayProps }"
    filter
    :filter-fields="['label', 'id']"
    filter-placeholder="输入型号名称或编号筛选"
    empty-filter-message="未找到匹配型号"
    placeholder="选择设备型号"
    :max-selected-labels="2"
    selected-items-label="已选 {0} 个型号"
    @show="align"
    @update:model-value="emit('update:modelValue', $event ?? [])"
  />
</template>
<script setup lang="ts">
import { ref } from 'vue';
import MultiSelect from 'primevue/multiselect';
import { useDrawerSelect } from './fit-drawer-select';

defineProps<{ modelValue: string[]; options: { id: string; label: string }[]; label: string; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [value: string[]] }>();
const picker = ref<InstanceType<typeof MultiSelect> & { $el: HTMLElement }>();
const { drawer, align, overlayProps } = useDrawerSelect(() => picker.value?.$el, () => true);
</script>
