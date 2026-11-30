<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronRight, FileText, ShieldCheck, UserRound } from 'lucide-vue-next';
import type { SessionUser } from '@itsm/contracts';

const props = defineProps<{ user: SessionUser }>();

type Step = { title: string; text: string };
type Illo = 'form' | 'list' | 'detail' | 'config' | 'confirm';
type Section = { id: string; title: string; summary: string; steps: Step[]; illo: Illo };
type Guide = { id: string; title: string; icon: 'user' | 'admin'; sections: Section[] };

const guides: Guide[] = [
  {
    id: 'user', title: '普通用户指南', icon: 'user', sections: [
      { id: 'submit', title: '提交报障', summary: '从服务目录选择服务，填写问题描述并提交，系统会自动派单。', illo: 'form', steps: [
        { title: '打开「服务目录」', text: '在左侧导航选择服务目录，找到与问题最匹配的服务项。' },
        { title: '填写报障内容', text: '填写问题标题、详细描述，并选择影响范围与紧急程度。' },
        { title: '提交工单', text: '确认信息无误后提交，系统会根据服务配置自动派给对应工程师。' },
      ] },
      { id: 'track', title: '查看工单进度', summary: '在「我提交的工单」随时查看状态和处理记录。', illo: 'list', steps: [
        { title: '打开「我提交的工单」', text: '左侧导航进入，按状态筛选或直接浏览列表。' },
        { title: '查看详情', text: '点击工单查看完整时间线和当前处理人、SLA 时限。' },
        { title: '关注状态变化', text: '状态依次经历排队、处理中、待补充、待确认、已关闭。' },
      ] },
      { id: 'reply', title: '补充信息', summary: '工程师需要更多信息时会请求补充，请及时回复。', illo: 'detail', steps: [
        { title: '收到「请求补充」', text: '工单进入「待我补充」状态，并收到钉钉通知。' },
        { title: '在详情里回复', text: '在工单详情补充信息并提交，工单回到工程师处理。' },
      ] },
      { id: 'confirm', title: '确认解决', summary: '工程师提交解决方案后，由你核实并确认关闭。', illo: 'confirm', steps: [
        { title: '核实解决方案', text: '工单进入「待确认」，检查问题是否已经解决。' },
        { title: '确认或重新打开', text: '已解决则「确认已解决」；未解决则「仍未解决」重新打开。' },
      ] },
      { id: 'feedback', title: '服务评价', summary: '故障工单关闭后可评分留言，帮助服务台改进。', illo: 'form', steps: [
        { title: '打开已关闭工单', text: '在工单详情下方找到服务评价。' },
        { title: '评分并留言', text: '给出 1-5 星评分，可附上文字反馈后提交。' },
      ] },
    ],
  },
  {
    id: 'admin', title: '平台管理员指南', icon: 'admin', sections: [
      { id: 'directory', title: '人员同步', summary: '维护钉钉通讯录同步，保证人员可登录和收通知。', illo: 'config', steps: [
        { title: '打开「人员同步」', text: '在系统管理下进入，查看同步状态和最近记录。' },
        { title: '手工同步', text: '点击「立即同步」触发一次手工同步，或等待每日自动同步。' },
        { title: '核查异常', text: '同步失败时查看异常原因，优先修复钉钉凭据或权限。' },
      ] },
      { id: 'structure', title: '服务组织', summary: '维护责任域、业务系统、岗位、任职与服务到岗位的映射。', illo: 'config', steps: [
        { title: '打开「服务组织」', text: '系统管理下进入，管理责任域、系统和岗位。' },
        { title: '维护映射', text: '为每项服务配置主责岗位与协办岗位。' },
        { title: '保存并发布', text: '所有变更需保存并发布后才会生效。' },
      ] },
      { id: 'dispatch', title: '派单配置', summary: '配置自动派单主备时限和统一兜底。', illo: 'config', steps: [
        { title: '打开「派单配置」', text: '为服务启用自动派单，设置主责/备责接单时限。' },
        { title: '配置统一兜底', text: '设置兜底负责人与备选，主备均失败时自动转交。' },
        { title: '保存发布', text: '保存配置并发布后，新工单按新规则派单。' },
      ] },
      { id: 'appointments', title: '支持组与岗位任职', summary: '维护支持组成员和岗位的主备任职及有效期。', illo: 'config', steps: [
        { title: '维护支持组', text: '在「支持组」增删成员。' },
        { title: '维护岗位任职', text: '在「岗位任职」为岗位设置主责、备责人员和有效期。' },
        { title: '保存生效', text: '确认后，自动派单按最新任职选择责任人。' },
      ] },
      { id: 'logs', title: '操作日志', summary: '统一检索所有后台变更记录。', illo: 'list', steps: [
        { title: '打开「操作日志」', text: '系统管理下进入，按模块、时间、操作人筛选。' },
        { title: '检索变更', text: '查看每次变更的前后值和操作人，用于审计回溯。' },
      ] },
    ],
  },
];

const active = ref(props.user.canManageRouting ? 'structure' : 'submit');
const activeSection = computed<Section>(() => {
  for (const guide of guides) for (const section of guide.sections) if (section.id === active.value) return section;
  return guides[0].sections[0];
});
const activeRole = computed(() => (guides.find(g => g.sections.some(s => s.id === active.value))?.id ?? 'user'));
const select = (id: string) => { active.value = id; };
</script>

<template>
  <section class="doc-layout" aria-label="系统使用说明">
    <aside class="doc-sidebar">
      <template v-for="guide in guides" :key="guide.id">
        <div class="doc-guide-title"><ShieldCheck v-if="guide.icon === 'admin'" :size="15" /><UserRound v-else :size="15" />{{ guide.title }}</div>
        <button v-for="section in guide.sections" :key="section.id" :class="{ active: active === section.id }" @click="select(section.id)">
          <FileText :size="14" /><span>{{ section.title }}</span>
        </button>
      </template>
    </aside>
    <div class="doc-content">
      <nav class="doc-breadcrumb"><span>{{ activeRole === 'admin' ? '平台管理员指南' : '普通用户指南' }}</span><ChevronRight :size="13" /><strong>{{ activeSection.title }}</strong></nav>
      <article>
        <h2>{{ activeSection.title }}</h2>
        <p class="doc-summary">{{ activeSection.summary }}</p>
        <svg class="doc-figure" viewBox="0 0 640 210" role="img" :aria-label="`${activeSection.title} 页面示意图`">
          <rect x="0" y="0" width="640" height="210" fill="#f4f7f9" rx="8" />
          <template v-if="activeSection.illo === 'form'">
            <rect x="32" y="28" width="132" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="44" y="44" width="108" height="10" fill="#0f766e" rx="3" />
            <rect x="44" y="66" width="88" height="8" fill="#e5ebef" rx="3" />
            <rect x="44" y="84" width="100" height="8" fill="#e5ebef" rx="3" />
            <rect x="44" y="102" width="76" height="8" fill="#e5ebef" rx="3" />
            <rect x="196" y="28" width="412" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="220" y="48" width="140" height="12" fill="#334155" rx="3" />
            <rect x="220" y="74" width="364" height="10" fill="#e5ebef" rx="3" />
            <rect x="220" y="98" width="364" height="52" fill="#f8fafc" stroke="#d7e0e6" rx="4" />
            <rect x="220" y="164" width="86" height="12" fill="#0f766e" rx="3" />
          </template>
          <template v-else-if="activeSection.illo === 'list'">
            <rect x="32" y="28" width="132" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="44" y="44" width="108" height="10" fill="#0f766e" rx="3" />
            <rect x="44" y="66" width="88" height="8" fill="#e5ebef" rx="3" />
            <rect x="196" y="28" width="412" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="216" y="44" width="372" height="22" fill="#eef3f6" rx="3" />
            <rect x="216" y="78" width="372" height="22" fill="#f8fafc" stroke="#d7e0e6" rx="3" />
            <rect x="216" y="112" width="372" height="22" fill="#f8fafc" stroke="#d7e0e6" rx="3" />
            <rect x="216" y="146" width="372" height="22" fill="#f8fafc" stroke="#d7e0e6" rx="3" />
          </template>
          <template v-else-if="activeSection.illo === 'detail' || activeSection.illo === 'confirm'">
            <rect x="32" y="28" width="132" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="44" y="44" width="108" height="10" fill="#0f766e" rx="3" />
            <rect x="196" y="28" width="412" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="220" y="46" width="200" height="12" fill="#334155" rx="3" />
            <rect x="220" y="72" width="364" height="60" fill="#f8fafc" stroke="#d7e0e6" rx="4" />
            <rect v-if="activeSection.illo === 'confirm'" x="220" y="146" width="96" height="12" fill="#0f766e" rx="3" />
            <rect v-else x="220" y="146" width="76" height="12" fill="#e5ebef" rx="3" />
          </template>
          <template v-else>
            <rect x="32" y="28" width="132" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="44" y="44" width="108" height="10" fill="#0f766e" rx="3" />
            <rect x="44" y="66" width="96" height="8" fill="#e5ebef" rx="3" />
            <rect x="44" y="84" width="72" height="8" fill="#e5ebef" rx="3" />
            <rect x="196" y="28" width="412" height="154" fill="#fff" stroke="#d7e0e6" rx="6" />
            <rect x="220" y="48" width="120" height="12" fill="#334155" rx="3" />
            <rect x="220" y="76" width="364" height="10" fill="#e5ebef" rx="3" />
            <rect x="220" y="100" width="180" height="10" fill="#e5ebef" rx="3" />
            <rect x="220" y="128" width="240" height="10" fill="#e5ebef" rx="3" />
            <rect x="220" y="164" width="86" height="12" fill="#0f766e" rx="3" />
          </template>
        </svg>
        <ol class="doc-steps">
          <li v-for="(step, index) in activeSection.steps" :key="step.title">
            <span class="step-num">{{ index + 1 }}</span>
            <div><h3>{{ step.title }}</h3><p>{{ step.text }}</p></div>
          </li>
        </ol>
      </article>
    </div>
  </section>
</template>

<style scoped>
.doc-layout{display:grid;grid-template-columns:230px 1fr;gap:20px;align-items:start}
.doc-sidebar{position:sticky;top:12px;display:grid;gap:4px;padding:10px;border:1px solid #e2e8ee;border-radius:8px;background:#fff}
.doc-guide-title{display:flex;align-items:center;gap:6px;padding:8px 8px 4px;font-size:12px;font-weight:700;color:#61727b}
.doc-sidebar button{display:flex;align-items:center;gap:8px;padding:8px 10px;border:0;border-radius:6px;background:transparent;font-size:13px;color:#334155;text-align:left;cursor:pointer}
.doc-sidebar button:hover{background:#f1f5f8}
.doc-sidebar button.active{background:#0f766e;color:#fff}
.doc-content{padding:18px 22px;border:1px solid #e2e8ee;border-radius:8px;background:#fff}
.doc-breadcrumb{display:flex;align-items:center;gap:6px;font-size:13px;color:#61727b;margin-bottom:10px}
.doc-content h2{margin:0 0 8px;font-size:20px}
.doc-summary{margin:0 0 14px;color:#4a5b64;font-size:14px;line-height:1.7}
.doc-figure{width:100%;max-width:640px;margin:0 0 16px;border:1px solid #e2e8ee;border-radius:8px}
.doc-steps{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.doc-steps li{display:flex;gap:12px}
.step-num{flex:0 0 26px;height:26px;display:grid;place-items:center;border-radius:50%;background:#0f766e;color:#fff;font-size:13px;font-weight:600}
.doc-steps h3{margin:0 0 4px;font-size:14px}
.doc-steps p{margin:0;font-size:13px;color:#4a5b64;line-height:1.6}
@media (max-width:820px){.doc-layout{grid-template-columns:1fr}.doc-sidebar{position:static}}
</style>
