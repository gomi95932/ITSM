<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { Boxes, Building2, LoaderCircle, Network, RefreshCw, ShieldCheck, Users } from 'lucide-vue-next';
import type { ServiceOverviewItem, ServiceOverviewResponse } from '@itsm/contracts';
import { api, errorText } from '../api';

const data = ref<ServiceOverviewResponse>(), loading = ref(false), error = ref('');

const domains = computed(() => {
  const map = new Map<string, ServiceOverviewItem[]>();
  for (const item of data.value?.items ?? []) {
    const key = item.domainName ?? '未归域服务';
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(item);
  }
  return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0], 'zh'));
});

const stats = computed(() => {
  const items = data.value?.items ?? [];
  const engineers = new Map<string, string>();
  for (const item of items) for (const engineer of item.engineers) engineers.set(engineer.id, engineer.name);
  return {
    services: items.length,
    domains: new Set(items.map(item => item.domainName ?? '未归域服务')).size,
    engineers: engineers.size,
    withPosition: items.filter(item => item.positionName).length,
  };
});

const typeLabel = (type: string) => (type === 'REQ' ? '服务请求' : type === 'INC' ? '报障' : '通用');
const dutyLabel = (duty: string) => (duty === 'PRIMARY' ? '主责' : '备责');
const avatarTone = (name: string) => {
  const tones = ['#0f766e', '#2563a9', '#7c3aed', '#b45309', '#be3a5b', '#0e7a7a', '#4f46a5', '#9a5b14'];
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) | 0;
  return tones[Math.abs(hash) % tones.length];
};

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
      <div>
        <h2>服务概览</h2>
        <p class="muted">服务目录到责任岗位、任职工程师的对应关系，由后台配置自动生成。</p>
      </div>
      <button class="icon-button" title="刷新" aria-label="刷新服务概览" :disabled="loading" @click="load"><RefreshCw :size="18" :class="{ spin: loading }" /></button>
    </div>

    <p v-if="error" class="error-banner" role="alert">{{ error }}</p>
    <div v-if="loading && !data" class="empty-state"><LoaderCircle class="spin" :size="28" /><p>正在加载</p></div>

    <template v-else-if="data">
      <div class="overview-stats" aria-label="概览统计">
        <div class="stat-tile"><span class="stat-icon teal"><Boxes :size="18" /></span><div><strong>{{ stats.services }}</strong><span>已发布服务</span></div></div>
        <div class="stat-tile"><span class="stat-icon blue"><Building2 :size="18" /></span><div><strong>{{ stats.domains }}</strong><span>责任域</span></div></div>
        <div class="stat-tile"><span class="stat-icon violet"><ShieldCheck :size="18" /></span><div><strong>{{ stats.withPosition }}</strong><span>已配置岗位</span></div></div>
        <div class="stat-tile"><span class="stat-icon amber"><Users :size="18" /></span><div><strong>{{ stats.engineers }}</strong><span>在岗工程师</span></div></div>
      </div>

      <section v-for="[domainName, items] in domains" :key="domainName" class="domain-section">
        <header class="domain-heading">
          <span class="domain-mark"><Network :size="16" /></span>
          <h3>{{ domainName }}</h3>
          <span class="domain-count">{{ items.length }} 项服务</span>
        </header>

        <div class="service-grid">
          <article v-for="item in items" :key="item.code" class="service-card">
            <div class="card-top">
              <div class="card-title">
                <strong>{{ item.name }}</strong>
                <span class="mono">{{ item.code }}</span>
              </div>
              <span class="type-badge" :data-type="item.type">{{ typeLabel(item.type) }}</span>
            </div>

            <div class="card-flow">
              <div class="flow-node"><span>支持组</span><strong>{{ item.groupName }}</strong></div>
              <span class="flow-arrow">→</span>
              <div class="flow-node"><span>责任岗位</span><strong>{{ item.positionName ?? '未配置' }}</strong></div>
            </div>

            <div class="card-meta">
              <span v-if="item.systemName" class="system-chip">{{ item.systemName }}</span>
              <span v-else class="system-chip muted">未关联业务系统</span>
            </div>

            <ul v-if="item.engineers.length" class="engineer-list">
              <li v-for="engineer in item.engineers" :key="`${engineer.id}:${engineer.duty}`">
                <span class="avatar" :style="{ background: avatarTone(engineer.name) }">{{ engineer.name.slice(0, 1) }}</span>
                <span class="engineer-name">{{ engineer.name }}</span>
                <span class="duty" :data-duty="engineer.duty">{{ dutyLabel(engineer.duty) }}</span>
              </li>
            </ul>
            <p v-else class="no-engineer">该岗位暂无有效任职人员</p>
          </article>
        </div>
      </section>

      <div v-if="!data.items.length" class="empty-state"><Network :size="30" /><p>暂无已发布服务</p></div>
    </template>
  </section>
</template>

<style scoped>
.overview-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:28px}
.stat-tile{display:flex;align-items:center;gap:14px;padding:18px 20px;border:1px solid #e2e8ee;border-radius:8px;background:#fff}
.stat-icon{width:38px;height:38px;display:grid;place-items:center;border-radius:8px;flex-shrink:0}
.stat-icon.teal{background:#eaf6f0;color:#15836d}
.stat-icon.blue{background:#edf2fd;color:#4a6fb0}
.stat-icon.violet{background:#f3eefa;color:#8660b5}
.stat-icon.amber{background:#fff3df;color:#b47b28}
.stat-tile div{display:flex;flex-direction:column;min-width:0}
.stat-tile strong{font-size:26px;line-height:1.15;font-variant-numeric:tabular-nums}
.stat-tile span{font-size:12px;color:#75838b}
.domain-section{margin-bottom:32px}
.domain-heading{display:flex;align-items:center;gap:10px;margin-bottom:14px}
.domain-mark{width:30px;height:30px;display:grid;place-items:center;border-radius:7px;background:#eaf6f0;color:#15836d}
.domain-heading h3{margin:0;font-size:16px}
.domain-count{font-size:12px;color:#8a969e;background:#f1f4f6;padding:3px 9px;border-radius:999px}
.service-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px}
.service-card{padding:18px;border:1px solid #e2e8ee;border-radius:8px;background:#fff;display:flex;flex-direction:column;gap:14px}
.service-card:hover{border-color:#8fc3b4;box-shadow:0 8px 24px #0f766e12}
.card-top{display:flex;justify-content:space-between;align-items:flex-start;gap:12px}
.card-title{display:flex;flex-direction:column;gap:4px;min-width:0}
.card-title strong{font-size:15px;overflow-wrap:anywhere}
.card-title .mono{color:#8a969e}
.type-badge{flex-shrink:0;font-size:11px;font-weight:600;padding:3px 8px;border-radius:5px;background:#edf1f4;color:#617582}
.type-badge[data-type=INC]{background:#ffecef;color:#bd2b44}
.type-badge[data-type=REQ]{background:#eaf2fb;color:#3977ad}
.card-flow{display:flex;align-items:stretch;gap:8px}
.flow-node{flex:1;min-width:0;padding:10px 12px;border:1px solid #e7edf0;border-radius:7px;background:#fafcfc;display:flex;flex-direction:column;gap:3px}
.flow-node span{font-size:11px;color:#8a969e}
.flow-node strong{font-size:13px;font-weight:600;overflow-wrap:anywhere}
.flow-arrow{align-self:center;color:#9ba8ae;flex-shrink:0}
.card-meta{display:flex;flex-wrap:wrap;gap:6px}
.system-chip{font-size:11px;padding:4px 9px;border-radius:5px;background:#f1f4f6;color:#5f6f78;overflow-wrap:anywhere}
.system-chip.muted{color:#8a969e;background:#f6f8f9}
.engineer-list{list-style:none;margin:0;padding:10px 0 0;border-top:1px dashed #e5ebee;display:grid;gap:8px}
.engineer-list li{display:flex;align-items:center;gap:9px;font-size:13px}
.avatar{width:26px;height:26px;border-radius:50%;color:#fff;font-size:12px;font-weight:600;display:grid;place-items:center;flex-shrink:0}
.engineer-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.duty{flex-shrink:0;margin-left:auto;font-size:11px;padding:2px 8px;border-radius:999px;background:#edf1f4;color:#617582}
.duty[data-duty=PRIMARY]{background:#e4f4ee;color:#167b60}
.duty[data-duty=BACKUP]{background:#fff3df;color:#a26b20}
.no-engineer{margin:0;padding:10px 0 0;border-top:1px dashed #e5ebee;font-size:12px;color:#a0abb1}
@media(max-width:900px){.overview-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){.overview-stats{grid-template-columns:minmax(0,1fr)}.service-grid{grid-template-columns:minmax(0,1fr)}.card-flow{flex-direction:column}.flow-arrow{transform:rotate(90deg);align-self:center}}
</style>
