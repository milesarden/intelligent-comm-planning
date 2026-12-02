<template>
  <AppDrawer
    :visible="!!store.accountForm"
    :title="store.accountForm?.id ? '编辑账号' : '新增账号'"
    @update:visible="!$event && store.allowLeave()"
  >
    <fieldset
      v-if="store.accountForm"
      :disabled="!store.canSave"
      class="system-form"
    >
      <label
        >登录名<input
          v-model="store.accountForm.username"
          :readonly="!!store.accountForm.id"
          maxlength="32"
          placeholder="小写字母开头，3–32 位"
      /></label>
      <label
        >显示名<input
          v-model="store.accountForm.name"
          maxlength="40"
      /></label>
      <label
        >部门<input
          v-model="store.accountForm.department"
          maxlength="60"
      /></label>
      <label
        >角色<select v-model="store.accountForm.roleId"
          ><option
            v-for="role in store.catalog?.roles"
            :key="role.id"
            :value="role.id"
            >{{ role.name }}</option
          ></select
        ></label
      >
      <label v-if="formal && !store.accountForm.id">初始密码<input v-model="initialPassword" type="password" autocomplete="new-password" maxlength="256" @input="store.secretDirty = !!initialPassword" /></label>
      <p class="muted">每个账号仅关联一个角色。登录名创建后不可修改；新增账号默认启用。</p>
    </fieldset>
    <p
      v-if="store.error"
      role="alert"
      >{{ uiVisibleText(store.error) }}</p
    >
    <template #footer
      ><button
        class="btn"
        :disabled="store.busy"
        @click="store.allowLeave()"
        >关闭</button
      ><button
        class="btn primary"
        :disabled="!store.canSave"
        @click="save"
        >保存账号</button
      ></template
    >
  </AppDrawer>
</template>
<script setup lang="ts">
import { uiVisibleText } from '../services/ui-copy';
import { useSystemStore } from '../stores/system';
import AppDrawer from './AppDrawer.vue';
import { onBeforeUnmount, ref, watch } from 'vue';
import { env } from '../config/env';
const store = useSystemStore();
const formal = env.mode === 'http', initialPassword = ref('');
watch(() => store.accountForm, () => { initialPassword.value = ''; store.secretDirty = false; });
onBeforeUnmount(() => { initialPassword.value = ''; });
async function save() { try { await store.save(false, { initialPassword: initialPassword.value }); } finally { initialPassword.value = ''; store.secretDirty = false; } }
// Mock 与 HTTP 共用账号表单；失权时只禁用，不清空输入。
</script>
<style scoped>
.system-form {
  border: 0;
  padding: 0;
  display: grid;
  gap: 18px;
}
.system-form label {
  display: grid;
  gap: 8px;
}
.system-form input,
.system-form select {
  width: 100%;
}
p {
  line-height: 1.8;
}
</style>
