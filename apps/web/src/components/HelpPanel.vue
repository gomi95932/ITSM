<script setup lang="ts">
import { computed, ref } from 'vue';
import { LifeBuoy, ShieldCheck, UserRound } from 'lucide-vue-next';
import type { SessionUser } from '@itsm/contracts';

const props = defineProps<{ user: SessionUser }>();
const tab = ref<'user' | 'admin'>(props.user.canManageRouting ? 'admin' : 'user');
const isAdmin = computed(() => !!props.user.canManageRouting);

const userSteps = [
  { title: '提交报障', text: '在「服务目录」选择对应服务，填写问题标题、详细描述和影响范围后提交。提交后系统会根据服务配置自动派给相应支持人员。' },
  { title: '查看进度', text: '在「我提交的工单」里随时查看处理状态。状态会经历排队、处理中、待补充、待确认等阶段。' },
  { title: '补充信息', text: '工程师处理过程中如果需要更多信息，会请求你补充。请在工单详情里及时回复，避免流程停滞。' },
  { title: '确认解决', text: '工程师提交解决方案后，工单会进入「待确认」。请你核实问题是否已解决，并确认关闭；若仍未解决可选择重新打开。' },
  { title: '服务评价', text: '故障工单关闭后，可对本次服务进行评分和留言，帮助服务台持续改进。' },
];

const adminSteps = [
  { title: '人员同步', text: '在「系统管理 → 人员同步」手工触发或等待每日自动同步钉钉通讯录；人员需关联钉钉后才能登录和收通知。' },
  { title: '服务组织', text: '在「系统管理 → 服务组织」维护责任域、业务系统、岗位、任职人员以及服务到岗位的映射关系。' },
  { title: '派单配置', text: '在「系统管理 → 派单配置」为服务启用自动派单，设置主责/备责接单时限，并配置统一兜底负责人。' },
  { title: '支持组与岗位任职', text: '在「系统管理 → 支持组 / 岗位任职」维护支持组成员和岗位的主责、备责任职及有效期。' },
  { title: '操作日志', text: '所有后台变更统一记录在「系统管理 → 操作日志」，可按模块、时间和操作人检索。' },
];
</script>

<template>
  <section aria-label="系统使用说明">
    <div class="section-heading">
      <h2>系统使用说明</h2>
      <div class="segmented">
        <button :class="{ selected: tab === 'user' }" @click="tab = 'user'"><UserRound :size="15" />普通用户</button>
        <button v-if="isAdmin" :class="{ selected: tab === 'admin' }" @click="tab = 'admin'"><ShieldCheck :size="15" />平台管理员</button>
      </div>
    </div>
    <p class="muted">以下为常用操作指引，覆盖日常报障与后台维护的主要流程。</p>
    <div v-if="tab === 'user'" class="help-list">
      <article v-for="(step, index) in userSteps" :key="step.title" class="help-card">
        <span class="help-index">{{ index + 1 }}</span>
        <div><h3>{{ step.title }}</h3><p>{{ step.text }}</p></div>
      </article>
    </div>
    <div v-else-if="isAdmin" class="help-list">
      <article v-for="(step, index) in adminSteps" :key="step.title" class="help-card">
        <span class="help-index">{{ index + 1 }}</span>
        <div><h3>{{ step.title }}</h3><p>{{ step.text }}</p></div>
      </article>
    </div>
    <div v-else class="empty-state"><LifeBuoy :size="30" /><p>该栏目仅对平台管理员开放。</p></div>
  </section>
</template>

<style scoped>
.help-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;margin-top:16px}
.help-card{display:flex;gap:12px;padding:14px;border:1px solid #e2e8ee;border-radius:8px;background:#fff}
.help-card h3{margin:0 0 6px;font-size:14px}
.help-card p{margin:0;font-size:13px;color:#4a5b64;line-height:1.6}
.help-index{flex:0 0 26px;height:26px;display:grid;place-items:center;border-radius:50%;background:#0f766e;color:#fff;font-size:13px;font-weight:600}
</style>
