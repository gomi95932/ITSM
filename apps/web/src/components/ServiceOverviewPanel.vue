<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { LayoutGrid, LoaderCircle, Network, RefreshCw } from 'lucide-vue-next';
import type { ServiceOverviewItem, ServiceOverviewResponse } from '@itsm/contracts';
import { api, errorText } from '../api';

const data = ref<ServiceOverviewResponse>(), loading = ref(false), error = ref('');
const grouped = computed(() => {
  const map = new Map<string, ServiceOverviewItem[]>();
  for (const item of data.value?.items ?? []) {
    const key = item.domainName ?? item.groupName;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(item);
  }
  return [...map.entries()];
});
const dutyLabel = (duty: string) => (duty === 'PRIMARY' ? '主责' : '备责');

async function load() {
  if (loading.value) return; loading.value = true; error.value = '';
  try { data.value = await api<ServiceOverviewResponse>('/service-overview'); }
  catch (e) { error.value = errorText(e); }
  finally { loading.value = false; }
}
onMounted(load);
</script>

<template>
  <section aria-label="服务概览">
    <div class="section-heading">
      <h2>服务概览</h2>
      <button class="icon-button" title="刷新" aria-label="刷新服务概览" :disabled="loading" @click="load"><RefreshCw :size="18" :class="{ spin: loading }" /></button>
    </div>
    <p class="muted">以下为当前已发布服务与责任岗位、任职工程师的对应关系，由后台配置自动生成。</p>
    <p v-if="error" class="error-banner" role="alert">{{ error }}</p>
    <div v-if="loading && !data" class="empty-state"><LoaderCircle class="spin" :size="28" /><p>正在加载</p></div>
    <template v-else-if="data">
      <section v-for="[groupName, items] in grouped" :key="groupName" class="overview-group">
        <div class="section-heading"><h3><Network :size="16" />{{ groupName }}</h3></div>
        <div class="overview-grid">
          <article v-for="item in items" :key="item.code" class="overview-card">
            <header><strong>{{ item.name }}</strong><span class="mono">{{ item.code }}</span></header>
            <dl>
              <div><dt>支持组</dt><dd>{{ item.groupName }}</dd></div>
              <div v-if="item.systemName"><dt>业务系统</dt><dd>{{ item.systemName }}</dd></div>
              <div><dt>责任岗位</dt><dd>{{ item.positionName ?? '未配置' }}</dd></div>
            </dl>
            <ul v-if="item.engineers.length" class="engineer-list">
              <li v-for="engineer in item.engineers" :key="`${engineer.id}:${engineer.duty}`">
                <span>{{ engineer.name }}</span>
                <span class="status" :data-status="engineer.duty === 'PRIMARY' ? 'IN_PROGRESS' : 'WAITING_USER'">{{ dutyLabel(engineer.duty) }}</span>
              </li>
            </ul>
            <p v-else class="muted">该岗位暂无有效任职人员</p>
          </article>
        </div>
      </section>
      <div v-if="!data.items.length" class="empty-state"><LayoutGrid :size="30" /><p>暂无已发布服务</p></div>
    </template>
  </section>
</template>

<style scoped>
.overview-group{margin-top:20px}
.overview-group h3{display:flex;align-items:center;gap:8px;margin:0;font-size:15px}
.overview-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px;margin-top:10px}
.overview-card{padding:14px;border:1px solid #e2e8ee;border-radius:8px;background:#fff}
.overview-card header{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:10px}
.overview-card dl{margin:0 0 10px;display:grid;gap:6px;font-size:13px}
.overview-card dl>div{display:flex;justify-content:space-between;gap:12px}
.overview-card dt{color:#61727b}
.overview-card dd{margin:0;text-align:right}
.engineer-list{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.engineer-list li{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:13px;padding:6px 8px;background:#f6f8fa;border-radius:6px}
</style>
