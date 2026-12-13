// Run with the local web dev server on port 5173. All API data is synthetic.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const origin = `http://127.0.0.1:${Number(process.env.HELP_PORT || 5173)}`;
const catalog = [
  ['INC-PC', '电脑与外设', '办公设备与软件', '电脑与外设'],
  ['INC-OA', 'OA 系统故障', '业务系统/OA/RPA等', 'OA系统'],
  ['INC-FLOW', 'OA 流程运行故障', '业务系统/OA/RPA等', 'OA系统'],
  ['GEN-OTHER', '其他 IT 事项', '其他与咨询', '其他'],
].map(([code, name, category, group]) => ({
  code, name, available: true, type: code.split('-')[0], formVersion: 1, fields: [],
  navigation: {path: [category, group, name].map((label, i) => ({id: `${i}-${label}`, name: label}))},
}));
const description = '今天上午 9 点电脑开机后一直蓝屏，重启两次仍无法进入桌面，只有我受影响。';
const subject = '电脑开机蓝屏，无法进入桌面';
const tickets = ['WAITING_USER', 'PENDING_CONFIRMATION', 'CLOSED'].map((status, index) => ({
  id: `00000000-0000-4000-8000-00000000000${index}`, number: `ITSM-0000000${3-index}`, requesterId: 'example', status,
  subject: [subject, 'OA 首页无法打开', '打印机无法打印'][index], serviceType: 'INC',
  serviceCode: index === 1 ? 'INC-OA' : 'INC-PC', priority: 'P3', priorityReviewState: 'NOT_REQUIRED',
  createdAt: '2026-12-11T01:05:00Z', updatedAt: `2026-12-11T0${4-index}:10:00Z`,
  ownerGroupName: index === 1 ? '应用支持组' : 'IT 服务台', assigneeName: '值班工程师',
  fields: {}, canFeedback: index === 2, description: index === 0 ? description : '示例问题',
}));
const fixtures = {
  '/auth/config': {mode: 'enterprise'}, '/auth/me': {id: 'example', name: '示例员工', groups: []},
  '/catalog': {items: catalog}, '/delegations': {items: []}, '/intake-policy': {securityContact: '公司安全应急联络人'},
  '/attachment-config': {configured: true, maxBytes: 20971520},
  '/tickets': {items: tickets, total: tickets.length, counts: {WAITING_USER: 1, PENDING_CONFIRMATION: 1}},
  '/admin/system-suggestions': {items: [], hasMore: false, isAdmin: false},
};
function match({text, answer}) {
  const oa = text.includes('OA');
  const codes = oa ? (answer ? ['INC-FLOW', 'INC-OA'] : []) : ['INC-PC'];
  return {id: 'example-draft', candidate: {subject: oa ? text : subject, serviceCode: oa ? null : 'INC-PC',
    recommendation: {intent: oa && !answer ? 'ACCESS' : 'INC', fallbackCode: 'GEN-OTHER',
      choices: codes.map(code => ({code, fields: {}, formVersion: 1}))}}};
}

const browser = await chromium.launch({channel: process.env.HELP_BROWSER || undefined});
try {
  const page = await browser.newPage({viewport: {width: 1120, height: 1400}, deviceScaleFactor: 1.5});
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => { throw error; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith('/api/v1/')) return route.continue();
    const key = url.pathname.slice('/api/v1'.length);
    const json = key === '/intake/interpret' ? match(route.request().postDataJSON()) :
      key.endsWith('/attachments') ? {items: [], configured: true} :
      fixtures[key] ?? tickets.find(ticket => key === `/tickets/${ticket.id}`);
    if (!json) throw Error(`Missing example data for ${key}`);
    await route.fulfill({json});
  });
  const button = name => page.getByRole('button', {name, exact: true}).first();
  const field = name => page.getByRole('combobox', {name, exact: true});
  const form = page.locator('.request-form');
  async function capture(name, first, last, highlight) {
    await first.waitFor();
    await last.waitFor();
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(0, 0);
    await highlight.evaluate(el => { el.style.outline = '2px solid #d46b14'; el.style.outlineOffset = '3px'; });
    const a = await first.boundingBox(), b = await last.boundingBox();
    const x = Math.min(a.x, b.x) - 12;
    const clip = {x, y: a.y - 12, width: Math.max(a.x+a.width, b.x+b.width)-x+12, height: b.y+b.height-a.y+24};
    await page.screenshot({path: fileURLToPath(new URL(`../apps/web/public/help/intake-${name}.png`, import.meta.url)),
      animations: 'disabled', clip});
    await highlight.evaluate(el => { el.style.removeProperty('outline'); el.style.removeProperty('outline-offset'); });
  }
  await page.goto(origin);
  const title = page.locator('.page-title');
  await button('查看ITSM-00000003').waitFor();
  await capture('entry', title, title, button('提交报障'));
  await capture('track', page.locator('.summary-strip'), page.locator('.ticket-table'), field('工单状态'));
  await button('提交报障').click();
  const problem = page.getByRole('textbox', {name: /您遇到了什么/});
  await problem.fill(description);
  await page.getByLabel('添加附件').waitFor();
  await capture('start', form, form, button('匹配服务'));
  await page.getByLabel('添加附件').setInputFiles({name: '蓝屏提示.png', mimeType: 'image/png', buffer: await form.screenshot()});
  const files = form.locator('.draft-attachments');
  await capture('files', files, files, files.locator('.attachment-tools'));
  await button('匹配服务').click();
  await field('影响范围').selectOption('INDIVIDUAL');
  await field('紧急程度').selectOption('HIGH');
  await capture('fields', form.locator('.match-result'), form.locator('.form-footer'), form.locator('.form-grid'));
  await button('核对信息').click();
  const review = page.locator('.review-page');
  await capture('review', review, review, button('确认提交'));
  await button('返回修改').click();
  await button('更换服务').click();
  await field('二级分类').selectOption({label: '电脑与外设'});
  await field('服务类型').selectOption('INC-PC');
  await capture('manual', form.locator('.category-picker'), field('服务类型'), button('重新匹配服务'));
  await button('重新匹配服务').click();
  await problem.fill('OA系统没有权限');
  await button('匹配服务').click();
  const options = form.locator('.match-options');
  await capture('access', options, options, button('以前可以，现在不行'));
  await button('以前可以，现在不行').click();
  await capture('choices', options, options, button('业务系统/OA/RPA等 / OA系统 / OA 系统故障'));
  await button('返回').click();
  const actions = page.locator('section.detail-section').filter({hasText: '处理操作'});
  await button('查看ITSM-00000003').click();
  await button('补充信息').click();
  await page.getByLabel('回复内容').fill('蓝屏提示已拍照，今天下午 2 点到 4 点方便协助排查。');
  await capture('reply', actions, actions, actions.locator('button[type=submit]'));
  await button('返回工单列表').click();
  await button('查看ITSM-00000002').click();
  await button('仍未解决').click();
  await page.getByLabel('原因').fill('重新登录后仍打不开 OA 首页，提示加载超时。');
  await capture('confirm', actions, actions, actions.locator('.action-list'));
  await button('返回工单列表').click();
  await button('查看ITSM-00000001').click();
  const feedback = page.getByRole('region', {name: '服务评价'});
  await page.getByLabel('满意度').selectOption('5');
  await page.getByLabel('补充意见').fill('已能正常打印，谢谢！');
  await capture('feedback', feedback, feedback, button('提交评价'));
  await button('返回工单列表').click();
  await button('合理化建议').click();
  await button('新增建议').click();
  await page.getByLabel('建议标题').fill('希望可以收藏常用服务');
  await page.getByLabel('改进建议').fill('我经常使用同一项服务，希望能从收藏中直接选择。');
  const suggestion = page.locator('form.action-form');
  await capture('suggestion', suggestion, suggestion, button('提交建议'));

  await button('系统使用说明').click();
  await page.getByRole('heading', {name: '一句话提交报障'}).waitFor();
  const guideFigure = page.getByRole('button', {name: /放大图片/}).first();
  await guideFigure.click();
  const preview = page.getByRole('dialog', {name: '使用说明图片预览'});
  await preview.waitFor();
  await page.keyboard.press('Escape');
  await preview.waitFor({state: 'hidden'});
  await page.getByRole('button', {name: '下一章'}).click();
  await page.getByRole('heading', {name: '权限追问与手动改选'}).waitFor();
  await page.setViewportSize({width: 390, height: 844});
  const chapters = page.getByLabel('选择指南章节');
  let figures = 0;
  for (let i = 0; i < 9; i++) {
    await chapters.selectOption({ index: i });
    const images = page.locator('.doc-content img');
    figures += await images.count();
    await images.evaluateAll(nodes => Promise.all(nodes.map(img => { img.loading = 'eager'; return img.decode(); })));
    const guideWidth = await page.locator('.doc-layout').evaluate(el => ({client: el.clientWidth, scroll: el.scrollWidth}));
    if (guideWidth.scroll > guideWidth.client + 1) throw Error(`Help guide overflows at chapter ${i+1}: ${JSON.stringify(guideWidth)}`);
  }
  if (figures !== 13 || !await button('下一章').isDisabled()) throw Error('Unexpected employee guide images or chapter boundary');
} finally { await browser.close(); }
