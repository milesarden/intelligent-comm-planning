<template>
  <AppSelect
    :model-value="modelValue" :disabled="disabled" :options="choices" :label="label"
    in-drawer filter @update:model-value="!disabled && emit('update:modelValue', $event)"
  />
</template>
<script setup lang="ts">
import { computed } from 'vue';
import AppSelect from './AppSelect.vue';

const props = withDefaults(defineProps<{
  modelValue: string; disabled: boolean; options: { id: string; label: string }[]; label?: string;
}>(), { label: '选择关系实体' });
const emit = defineEmits<{ 'update:modelValue': [value: string] }>();
const choices = computed(() => [{ id: '', label: '请选择' }, ...props.options.map(item => ({
  id: item.id, label: (item.label || '未命名实体') + ' · ' + (item.id.startsWith('new:') ? '本单新增' : item.id),
}))]);
</script>
