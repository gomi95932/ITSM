<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { ChevronLeft, ChevronRight, Image as ImageIcon, ShieldCheck, UserRound, X } from 'lucide-vue-next';
import type { SessionUser } from '@itsm/contracts';
import { employeeGuide, type HelpSection } from '../employee-guide';
import { adminGuide } from '../admin-guide';

const props = defineProps<{ user: SessionUser }>();

type Guide = { id: string; title: string; icon: 'user' | 'admin'; sections: HelpSection[] };

const guides: Guide[] = [
  { id: 'user', title: '员工提单与跟进', icon: 'user', sections: employeeGuide },
  { id: 'admin', title: '平台管理员指南', icon: 'admin', sections: adminGuide },
];

const active = ref(props.user.canManageRouting ? adminGuide[0].id : employeeGuide[0].id);
const sidebar = ref<HTMLElement>();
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
  sidebar.value?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  content.value?.scrollIntoView({ block: 'start' });
};
const move = (offset: number) => {
  const next = activeGuide.value.sections[activeIndex.value + offset];
  if (next) select(next.id);
};
</script>

<template>
  <section class="doc-layout" aria-label="系统使用说明">
    <aside ref="sidebar" class="doc-sidebar">
      <select class="chapter-picker" aria-label="选择指南章节" :value="active" @change="select(($event.target as HTMLSelectElement).value)">
        <optgroup v-for="guide in guides" :key="guide.id" :label="guide.title">
          <option v-for="(section, index) in guide.sections" :key="section.id" :value="section.id">{{ index + 1 }}. {{ section.title }}</option>
        </optgroup>
      </select>
      <details v-for="guide in guides" :key="guide.id" :open="activeGuide.id === guide.id">
        <summary><ShieldCheck v-if="guide.icon === 'admin'" :size="15" /><UserRound v-else :size="15" />{{ guide.title }}<ChevronRight :size="15" /></summary>
        <nav :aria-label="guide.title">
          <button v-for="(section, index) in guide.sections" :key="section.id" :class="{ active: active === section.id }" :aria-current="active === section.id ? 'page' : undefined" @click="select(section.id)">
            <span class="chapter-number">{{ String(index + 1).padStart(2, '0') }}</span>{{ section.title }}
          </button>
        </nav>
      </details>
    </aside>
    <div ref="content" class="doc-content">
      <nav class="doc-breadcrumb"><span>{{ activeGuide.title }}</span><ChevronRight :size="13" /><strong>{{ activeSection.title }}</strong></nav>
      <article>
        <h2>{{ activeSection.title }}</h2>
        <p class="doc-summary">{{ activeSection.summary }}</p>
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
      <figure><div class="figure-scroll"><img :src="enlargedFigure.image" :alt="enlargedFigure.caption"/></div><figcaption>{{ enlargedFigure.caption }}</figcaption></figure>
    </div>
  </section>
</template>

<style scoped>
.doc-layout{display:grid;grid-template-columns:230px minmax(0,1fr);gap:20px;align-items:start}
.doc-sidebar{position:sticky;top:12px;max-height:calc(100dvh - 24px);overflow:auto;padding:10px;border:1px solid #e2e8ee;border-radius:8px;background:#fff}
.doc-sidebar summary{display:flex;align-items:center;gap:6px;padding:10px 8px;font-size:14px;font-weight:700;color:#334155;cursor:pointer}
.doc-sidebar summary::-webkit-details-marker{display:none}
.doc-sidebar summary svg:last-child{margin-left:auto}
.doc-sidebar details[open] summary svg:last-child{transform:rotate(90deg)}
.doc-sidebar nav{display:grid;gap:3px}
.chapter-picker{display:none}
.chapter-number{font-size:12px;font-variant-numeric:tabular-nums;color:#61727b}
.active .chapter-number{color:inherit}
.doc-sidebar button{display:flex;align-items:center;justify-content:flex-start;gap:8px;min-width:0;padding:8px 10px;border:0;border-radius:6px;background:transparent;font-size:13px;color:#334155;text-align:left;cursor:pointer}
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
@media (max-width:820px){
  .figure-modal{padding:60px 10px 10px;grid-template-columns:minmax(0,1fr)}
  .figure-modal figure{width:100%;max-height:100%;min-width:0}
  .figure-scroll{overflow:auto;max-height:calc(100dvh - 150px);background:#fff}
  .figure-modal img{width:900px;max-width:none;max-height:none}
}
@media (max-width:820px){
  .doc-layout{grid-template-columns:minmax(0,1fr);gap:12px}
  .doc-sidebar{position:static;padding:0;border:none;min-width:0}
  .doc-sidebar details,.zoom-hint{display:none}
  .chapter-picker{display:block;width:100%;min-width:0}
  .doc-content{padding:16px}
  .doc-pager{gap:8px}
  .doc-pager button{padding:8px}
}
</style>
