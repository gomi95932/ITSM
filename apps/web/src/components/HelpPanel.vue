<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, FileText, Image as ImageIcon, ShieldCheck, UserRound, X } from 'lucide-vue-next';
import type { SessionUser } from '@itsm/contracts';
import { employeeGuide, type HelpSection } from '../employee-guide';

const props = defineProps<{ user: SessionUser }>();

type Guide = { id: string; title: string; icon: 'user' | 'admin'; sections: HelpSection[] };

const guides: Guide[] = [
  { id: 'user', title: '员工提单与跟进', icon: 'user', sections: employeeGuide },
  {
    id: 'admin', title: '平台管理员指南', icon: 'admin', sections: [
      { id: 'directory', title: '人员同步', summary: '维护钉钉通讯录同步，保证人员可登录和收通知。', image: '/help/directory.png', steps: [
        { title: '打开「人员同步」', text: '在系统管理下进入，查看同步状态和最近记录。' },
        { title: '手工同步', text: '点击「立即同步」触发一次手工同步，或等待每日自动同步。' },
        { title: '核查异常', text: '同步失败时查看异常原因，优先修复钉钉凭据或权限。' },
      ] },
      { id: 'structure', title: '服务组织', summary: '维护责任域、业务系统、岗位、任职与服务到岗位的映射。', image: '/help/structure.png', steps: [
        { title: '打开「服务组织」', text: '系统管理下进入，管理责任域、系统和岗位。' },
        { title: '维护映射', text: '为每项服务配置主责岗位与协办岗位。' },
        { title: '保存并发布', text: '所有变更需保存并发布后才会生效。' },
      ] },
      { id: 'dispatch', title: '派单配置', summary: '配置自动派单主备时限和统一兜底。', image: '/help/dispatch.png', steps: [
        { title: '打开「派单配置」', text: '为服务启用自动派单，设置主责/备责接单时限。' },
        { title: '配置统一兜底', text: '设置兜底负责人与备选，主备均失败时自动转交。' },
        { title: '保存发布', text: '保存配置并发布后，新工单按新规则派单。' },
      ] },
      { id: 'appointments', title: '支持组与岗位任职', summary: '维护支持组成员和岗位的主备任职及有效期。', image: '/help/appointments.png', steps: [
        { title: '维护支持组', text: '在「支持组」增删成员。' },
        { title: '维护岗位任职', text: '在「岗位任职」为岗位设置主责、备责人员和有效期。' },
        { title: '保存生效', text: '确认后，自动派单按最新任职选择责任人。' },
      ] },
      { id: 'logs', title: '操作日志', summary: '统一检索所有后台变更记录。', image: '/help/logs.png', steps: [
        { title: '打开「操作日志」', text: '系统管理下进入，按模块、时间、操作人筛选。' },
        { title: '检索变更', text: '查看每次变更的前后值和操作人，用于审计回溯。' },
      ] },
    ],
  },
];

const active = ref(props.user.canManageRouting ? 'structure' : 'submit');
const content = ref<HTMLElement>();
const activeGuide = computed(() => guides.find(guide => guide.sections.some(section => section.id === active.value)) ?? guides[0]);
const activeIndex = computed(() => Math.max(0, activeGuide.value.sections.findIndex(section => section.id === active.value)));
const activeSection = computed(() => activeGuide.value.sections[activeIndex.value]);
const enlargedFigure = ref<{ image: string; caption: string } | null>(null);
const closePreviewOnEscape = (event: KeyboardEvent) => {
  if (event.key === 'Escape') enlargedFigure.value = null;
};
watch(enlargedFigure, figure => {
  if (figure) window.addEventListener('keydown', closePreviewOnEscape);
  else window.removeEventListener('keydown', closePreviewOnEscape);
});
onBeforeUnmount(() => window.removeEventListener('keydown', closePreviewOnEscape));
const select = async (id: string) => {
  active.value = id;
  await nextTick();
  content.value?.scrollIntoView({ block: 'start' });
};
const move = (offset: number) => {
  const next = activeGuide.value.sections[activeIndex.value + offset];
  if (next) select(next.id);
};
</script>

<template>
  <section class="doc-layout" aria-label="系统使用说明">
    <aside class="doc-sidebar">
      <template v-for="guide in guides" :key="guide.id">
        <div class="doc-guide-title"><ShieldCheck v-if="guide.icon === 'admin'" :size="15" /><UserRound v-else :size="15" />{{ guide.title }}</div>
        <button v-for="section in guide.sections" :key="section.id" :class="{ active: active === section.id }" :aria-current="active === section.id ? 'page' : undefined" @click="select(section.id)">
          <FileText :size="14" /><span>{{ section.title }}</span>
        </button>
      </template>
    </aside>
    <div ref="content" class="doc-content">
      <nav class="doc-breadcrumb"><span>{{ activeGuide.title }}</span><ChevronRight :size="13" /><strong>{{ activeSection.title }}</strong></nav>
      <article>
        <h2>{{ activeSection.title }}</h2>
        <p class="doc-summary">{{ activeSection.summary }}</p>
        <button v-if="activeSection.image" class="figure-button admin-figure" type="button" :aria-label="`放大图片：${activeSection.title} 页面截图`" @click="enlargedFigure = { image: activeSection.image, caption: `${activeSection.title} 页面截图` }">
          <img class="doc-figure" :src="activeSection.image" :alt="`${activeSection.title} 页面截图`" loading="lazy" />
          <span class="figure-caption"><ImageIcon :size="14"/>{{ activeSection.title }} 页面截图<span class="zoom-hint">点击查看大图</span></span>
        </button>
        <ol class="doc-steps">
          <li v-for="(step, index) in activeSection.steps" :key="step.title">
            <span class="step-num" aria-hidden="true">{{ index + 1 }}</span>
            <div class="step-body"><h3>{{ step.title }}</h3><p>{{ step.text }}</p>
              <blockquote v-if="step.example" class="doc-example"><strong>填写示例</strong><span>{{ step.example }}</span></blockquote>
              <figure v-if="step.figure" class="doc-figure-wrap">
                <button class="figure-button" type="button" :aria-label="`放大图片：${step.figure.caption}`" @click="enlargedFigure = step.figure">
                  <img class="doc-figure" :src="step.figure.image" :alt="step.figure.caption" loading="lazy" />
                  <span class="figure-caption"><ImageIcon :size="14"/>{{ step.figure.caption }}<span class="zoom-hint">点击查看大图</span></span>
                </button>
              </figure>
            </div>
          </li>
        </ol>
        <nav class="doc-pager" aria-label="使用说明章节导航">
          <button class="secondary" type="button" :disabled="activeIndex === 0" @click="move(-1)"><ChevronLeft :size="16"/>上一章</button>
          <span>{{ activeIndex + 1 }} / {{ activeGuide.sections.length }}</span>
          <button class="secondary" type="button" :disabled="activeIndex >= activeGuide.sections.length - 1" @click="move(1)">下一章<ChevronRight :size="16"/></button>
        </nav>
      </article>
    </div>
    <div v-if="enlargedFigure" class="figure-modal" role="dialog" aria-modal="true" aria-label="使用说明图片预览" @click.self="enlargedFigure = null">
      <button class="icon-button figure-close" type="button" aria-label="关闭图片预览" title="关闭" autofocus @click="enlargedFigure = null"><X :size="20"/></button>
      <figure><img :src="enlargedFigure.image" :alt="enlargedFigure.caption"/><figcaption>{{ enlargedFigure.caption }}</figcaption></figure>
    </div>
  </section>
</template>

<style scoped>
.doc-layout{display:grid;grid-template-columns:230px minmax(0,1fr);gap:20px;align-items:start}
.doc-sidebar{position:sticky;top:12px;display:grid;gap:4px;padding:10px;border:1px solid #e2e8ee;border-radius:8px;background:#fff}
.doc-guide-title{display:flex;align-items:center;gap:6px;padding:8px 8px 4px;font-size:12px;font-weight:700;color:#61727b}
.doc-sidebar button{display:flex;align-items:center;gap:8px;min-width:0;padding:8px 10px;border:0;border-radius:6px;background:transparent;font-size:13px;color:#334155;text-align:left;cursor:pointer}
.doc-sidebar button span{overflow-wrap:anywhere}
.doc-sidebar button:hover{background:#f1f5f8}
.doc-sidebar button.active{background:#0f766e;color:#fff}
.doc-content{padding:18px 22px;border:1px solid #e2e8ee;border-radius:8px;background:#fff;min-width:0}
.doc-breadcrumb{display:flex;align-items:center;gap:6px;font-size:13px;color:#61727b;margin-bottom:10px}
.doc-content h2{margin:0 0 8px;font-size:20px}
.doc-summary{margin:0 0 14px;color:#4a5b64;font-size:14px;line-height:1.7}
.doc-steps{list-style:none;margin:0;padding:0;display:grid;gap:18px}
.doc-steps li{display:flex;gap:12px;min-width:0}
.step-num{flex:0 0 26px;height:26px;display:grid;place-items:center;border-radius:50%;background:#0f766e;color:#fff;font-size:13px;font-weight:600}
.step-body{min-width:0;flex:1}
.doc-steps h3{margin:0 0 4px;font-size:14px}
.doc-steps p{margin:0;font-size:13px;color:#4a5b64;line-height:1.6}
.doc-example{display:grid;gap:5px;margin:10px 0;padding:10px 12px;border-left:3px solid #0f766e;background:#f1f7f6;color:#334155;font-size:13px;line-height:1.6}
.doc-example strong{font-size:12px;color:#0f766e}
.doc-figure-wrap{margin:12px 0 0}
.admin-figure{margin:0 0 16px;text-align:left}
.figure-button{display:block;width:100%;max-width:900px;padding:0;border:1px solid #dbe4e8;border-radius:6px;background:#f7f9fa;text-align:left;cursor:zoom-in;overflow:hidden}
.doc-figure{display:block;width:100%;height:auto;background:#f6f8fa}
.figure-caption{display:flex;align-items:center;gap:7px;padding:8px 10px;color:#52636c;font-size:12px;line-height:1.5}
.zoom-hint{margin-left:auto;color:#0f766e;white-space:nowrap}
.doc-pager{display:flex;align-items:center;justify-content:space-between;margin-top:24px;padding-top:14px;border-top:1px solid #e2e8ee}
.doc-pager span{font-size:12px;color:#61727b}
.doc-pager button{display:flex;align-items:center;gap:5px}
.figure-modal{position:fixed;z-index:1000;inset:0;display:grid;place-items:center;padding:24px;background:rgba(15,23,42,.82)}
.figure-modal figure{max-width:min(1200px,96vw);max-height:90vh;margin:0}
.figure-modal img{display:block;max-width:100%;max-height:82vh;object-fit:contain;background:#fff}
.figure-modal figcaption{padding:9px 12px;background:#fff;color:#334155;font-size:13px}
.figure-close{position:absolute;top:16px;right:16px;background:#fff}
@media (max-width:820px){.doc-layout{grid-template-columns:minmax(0,1fr);gap:12px}.doc-sidebar{position:static;display:flex;flex-wrap:wrap;align-items:center;gap:4px;padding:8px}.doc-guide-title{flex:0 0 100%;padding:5px 8px}.doc-sidebar button{flex:0 1 auto;padding:7px 9px}.doc-content{padding:16px}.doc-pager{gap:8px}.doc-pager button{padding:8px}.zoom-hint{display:none}}
</style>
