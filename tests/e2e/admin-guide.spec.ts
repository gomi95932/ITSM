import { test, expect } from './fixtures';
import { adminGuide } from '../../apps/web/src/admin-guide';
import { employeeGuide } from '../../apps/web/src/employee-guide';

for (const width of [1440, 390]) {
  test(`illustrated help, chapter navigation and image preview at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 });
    const fixtures: Record<string, unknown> = {
      '/auth/config': { mode: 'enterprise' },
      '/auth/me': { id: 'admin-example', name: '示例管理员', groups: [], canManageRouting: true, canManageRoles: true },
      '/intake-policy': { securityContact: '公司安全应急联络人' },
      '/catalog': { items: [] },
      '/tickets': { items: [], counts: {}, total: 0 },
    };
    await page.route('**/api/v1/**', route => {
      const path = new URL(route.request().url()).pathname.slice('/api/v1'.length);
      return route.fulfill({ json: fixtures[path] });
    });
    await page.goto('/');
    await page.getByRole('button', { name: '系统使用说明' }).click();
    const guide = page.getByRole('region', { name: '系统使用说明' });
    const next = guide.getByRole('button', { name: '下一章' });
    const previous = guide.getByRole('button', { name: '上一章' });
    const picker = guide.getByLabel('选择指南章节');
    await expect(guide.getByRole('heading', { name: '查服务由谁负责' })).toBeVisible();
    for (const chapters of [adminGuide, employeeGuide]) {
      if (chapters === employeeGuide) {
        if (width === 390) await picker.selectOption('submit');
        else {
          await guide.getByText('员工提单与跟进', { exact: true }).click();
          await guide.getByRole('button', { name: /一句话提交报障/ }).click();
        }
      }
      await expect(previous).toBeDisabled();
      for (const [index, chapter] of chapters.entries()) {
        if (index) await next.click();
        await expect(guide.locator('h2')).toHaveText(chapter.title);
        if (width === 390) await expect(picker).toHaveValue(chapter.id);
        else await expect(guide.locator('[aria-current]')).toContainText(chapter.title);
        const images = guide.locator('article img');
        const figures = chapter.steps.filter(step => step.figure);
        expect(figures.length).toBeGreaterThan(0);
        await expect(images).toHaveCount(figures.length);
        await images.evaluateAll(nodes => Promise.all(nodes.map(node => {
          const img = node as HTMLImageElement;
          img.loading = 'eager';
          return img.decode();
        })));
        expect(await guide.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
        if (chapter.id === 'overview' || chapter.id === 'calendar') {
          await guide.screenshot({ path: testInfo.outputPath(`${chapter.id}-${width}.png`) });
          await guide.getByRole('button', { name: /放大图片/ }).first().click();
          const preview = page.getByRole('dialog', { name: '使用说明图片预览' });
          await expect(preview.getByRole('img', { name: figures[0].figure!.caption })).toHaveAttribute('src', figures[0].figure!.image);
          if (width === 390) expect(await preview.locator('.figure-scroll').evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
          await page.keyboard.press('Escape');
          await expect(preview).toBeHidden();
        }
      }
      await expect(next).toBeDisabled();
      await previous.click();
      await expect(guide.locator('h2')).toHaveText(chapters[chapters.length - 2].title);
    }
  });
}
