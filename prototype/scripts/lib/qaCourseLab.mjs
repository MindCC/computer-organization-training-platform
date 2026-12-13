/**
 * 讲义四项实验的共用入口步骤。
 *
 * 学生登录后要先点落地页的「开始第一个实验」才会进到「计算机组成 · 3D 探索」页，
 * 那里才有「📋 讲义实验」菜单。开发服务器首编译较慢时，这一次点击偶尔会被丢掉
 * （点完仍停在学生首页），所以这里带重试：点完等菜单出现，没出现就再点一次。
 */

/** 四项实验在菜单里的文案、核心器件与标题片段，顺序与 COURSE_LABS 一致。 */
export const COURSE_LAB_MENU = [
  { menu: '运算器组成', device: '74LS181', hero: '运算器组成' },
  { menu: '双端口存储器', device: 'RAM 6116', hero: '双端口存储器' },
  { menu: '数据通路', device: '74LS273', hero: '数据通路' },
  { menu: 'CPU组成与机器指令的执行实验', device: '控存 2716', hero: 'CPU 组成' },
];

/**
 * 进入带「讲义实验」菜单的实验页。
 *
 * 两条路都可以：
 * 1. 空状态首页的「开始第一个实验」（学情为 0 的新学生才有这个按钮）；
 * 2. 「实训平台 → 任意章节实验」，已有学习记录的学生走这条。
 * 开发服务器首编译较慢时点击偶尔被丢掉，所以每一步都带重试。
 */
export async function enterCourseLabPage(page, { expect } = {}) {
  const menu = page.locator('.lab-course-lab-menu');
  const visible = async (locator, timeout = 15_000) => {
    try {
      if (expect) await expect(locator).toBeVisible({ timeout });
      else await locator.waitFor({ state: 'visible', timeout });
      return true;
    } catch {
      return false;
    }
  };

  // 快路：空状态引导按钮
  const cta = page.getByRole('button', { name: '开始第一个实验' });
  if (await cta.count()) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await cta.click().catch(() => {});
      if (await visible(menu)) return;
      await page.waitForTimeout(1500);
    }
  }

  // 常路：侧边栏「实训平台」→ 第一个章节实验
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const nav = page.getByRole('button', { name: '实训平台', exact: true }).first();
    if (await nav.count()) await nav.click().catch(() => {});
    const firstExperiment = page.locator('.training-experiment').first();
    if (await visible(firstExperiment)) {
      await firstExperiment.click().catch(() => {});
      if (await visible(menu)) return;
    }
    await page.waitForTimeout(1500);
  }

  throw new Error('没能进入讲义实验列表：.lab-course-lab-menu 始终不可见');
}

/** 展开菜单并核对四项实验的文案与顺序。 */
export async function assertCourseLabMenu(page, { expect, assert }) {
  await page.locator('.lab-course-lab-menu > summary').first().click();
  await expect(page.locator('.lab-course-lab-list')).toBeVisible();
  const listed = await page.locator('.lab-course-lab-list button span').allTextContents();
  assert.deepEqual(listed, COURSE_LAB_MENU.map((item) => item.menu), `菜单应完整列出四项实验：${listed.join('、')}`);
  return listed;
}
