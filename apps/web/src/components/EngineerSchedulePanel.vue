<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { CalendarClock, LoaderCircle, RefreshCw } from 'lucide-vue-next';
import type { EngineerScheduleResponse } from '@itsm/contracts';
import { api, errorText } from '../api';
import { formatDate } from '../labels';

const data = ref<EngineerScheduleResponse>(), loading = ref(false), error = ref('');
const dutyLabel = (duty: string) => (duty === 'PRIMARY' ? '主责' : duty === 'BACKUP' ? '备责' : duty);

async function load() {
  if (loading.value) return; loading.value = true; error.value = '';
  try { data.value = await api<EngineerScheduleResponse>('/engineer-schedule'); }
  catch (e) { error.value = errorText(e); }
  finally { loading.value = false; }
}
onMounted(load);
</script>

<template>
  <section aria-label="工程师服务时间与排班">
    <div class="section-heading">
      <h2>工程师服务时间与排班</h2>
      <button class="icon-button" title="刷新" aria-label="刷新排班" :disabled="loading" @click="load"><RefreshCw :size="18" :class="{ spin: loading }" /></button>
    </div>
    <p class="muted">以下为岗位任职的当前排班与服务时间，由任职配置自动生成。</p>
    <p v-if="error" class="error-banner" role="alert">{{ error }}</p>
    <div v-if="loading && !data" class="empty-state"><LoaderCircle class="spin" :size="28" /><p>正在加载</p></div>
    <template v-else-if="data">
      <div class="table-wrap">
        <table>
          <thead><tr><th>工程师</th><th>责任域</th><th>岗位</th><th>支持组</th><th>职责</th><th>服务开始</th><th>服务结束</th></tr></thead>
          <tbody>
            <template v-for="row in data.items" :key="row.engineerId">
              <tr v-for="(appointment, index) in row.appointments" :key="`${row.engineerId}:${appointment.positionId}:${appointment.duty}`">
                <td v-if="index === 0" :rowspan="row.appointments.length">{{ row.engineerName }}</td>
                <td>{{ appointment.domainName }}</td>
                <td>{{ appointment.positionName }}</td>
                <td>{{ appointment.groupName }}</td>
                <td><span class="status" :data-status="appointment.duty === 'PRIMARY' ? 'IN_PROGRESS' : 'WAITING_USER'">{{ dutyLabel(appointment.duty) }}</span></td>
                <td>{{ appointment.validFrom ? formatDate(appointment.validFrom) : '长期' }}</td>
                <td>{{ appointment.validTo ? formatDate(appointment.validTo) : '长期' }}</td>
              </tr>
            </template>
          </tbody>
        </table>
        <div v-if="!data.items.length" class="empty-state"><CalendarClock :size="30" /><p>暂无有效任职排班</p></div>
      </div>
    </template>
  </section>
</template>

<style scoped>
td:first-child{font-weight:600}
</style>
