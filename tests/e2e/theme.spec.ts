// 两个插件在深浅两种主题下的界面：既做配色断言，也各出一张截图到 artifacts/theme-review/ 供人工复核。
import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { CaptureOverlayPage, installZtoolsStub } from '../pages/CaptureOverlayPage'
import { OcrPage, installOcrHostStub } from '../pages/OcrPage'
import { LOCAL_TARGET, NAS_TARGET, SSH_TARGET, TransferPage, installTransferStub } from '../pages/TransferPage'

const OUT = path.join('artifacts', 'theme-review')
const THEMES = [
  // name, 是否深色, 各个界面用到的颜色
  { name: 'light', dark: false, surface: 'rgb(255, 255, 255)', text: 'rgb(51, 51, 51)', hover: 'rgb(243, 244, 246)', onPrimary: 'rgb(255, 255, 255)' },
  { name: 'dark', dark: true, surface: 'rgb(55, 65, 81)', text: 'rgb(243, 244, 246)', hover: 'rgba(255, 255, 255, 0.06)', onPrimary: 'rgb(31, 41, 55)' }
]
const shot = (page: Page, name: string) => page.screenshot({ path: path.join(OUT, `${name}.png`) })

test.beforeAll(() => {
  fs.mkdirSync(OUT, { recursive: true })
})

for (const theme of THEMES) {
  test.describe(`${theme.name}`, () => {
    test('大古截图：主页面与配置面板', async ({ page }) => {
      await installOcrHostStub(page, { isDark: theme.dark })
      const ocr = new OcrPage(page)
      await ocr.goto()

      await expect(page.locator('html')).toHaveClass(theme.dark ? /dark/ : /^(?!.*dark)/)
      await expect(page.locator('body')).toHaveCSS('color', theme.text)
      await shot(page, `ocr-main-${theme.name}`)

      await ocr.openConfig()
      await expect(page.locator('.config-panel')).toHaveCSS('background-color', theme.surface)
      await expect(page.locator('#saveConfigBtn')).toHaveCSS('color', theme.onPrimary)
      await expect(page.locator('.switch-ui')).toHaveCSS('background-color', theme.dark ? 'rgb(75, 85, 99)' : 'rgb(229, 231, 235)')
      await shot(page, `ocr-config-${theme.name}`)
    })

    test('大古截图：截图与编辑窗口的工具条', async ({ page }) => {
      await page.addInitScript(installZtoolsStub())
      // 覆盖层替身没有主题接口，这里补上，和真实宿主一样由宿主告知深浅色
      await page.addInitScript((dark: boolean) => {
        const host = (window as any).ztools
        host.getThemeInfo = () => ({ isDark: dark })
        host.onThemeChange = () => {}
      }, theme.dark)
      const overlay = new CaptureOverlayPage(page)
      await overlay.goto()
      await overlay.selectRegion({ x: 120, y: 90 }, { x: 820, y: 560 })
      // 选中文字工具，带下拉框、开关组和调色板的次级工具条会显示出来
      await overlay.tool('text').click()
      await expect(overlay.subtoolbar).toBeVisible()

      await expect(page.locator('html')).toHaveClass(theme.dark ? /dark/ : /^(?!.*dark)/)
      await expect(page.locator('.capture-row').first()).toHaveCSS('background-color', theme.surface)
      await expect(page.locator('.capture-select select')).toHaveCSS('background-color', theme.surface)
      await expect(page.locator('.capture-toggle-group').first()).toHaveCSS('background-color', theme.hover)
      await expect(page.locator('.capture-btn.capture-primary')).toHaveCSS('color', theme.onPrimary)
      await shot(page, `ocr-overlay-${theme.name}`)
      const box = await page.locator('#capture-toolbar').boundingBox()
      if (box) {
        await page.screenshot({
          path: path.join(OUT, `ocr-overlay-toolbar-${theme.name}.png`),
          clip: { x: Math.max(0, box.x - 16), y: Math.max(0, box.y - 16), width: box.width + 32, height: box.height + 32 }
        })
      }
    })

    test('大古快传：目标列表与配置页', async ({ page }) => {
      const secrets = { passwords: { [SSH_TARGET.id]: 'p@ss word&%' } }
      await page.addInitScript(installTransferStub(), {
        config: { targets: [LOCAL_TARGET, SSH_TARGET, NAS_TARGET], downloadDir: '', lastUsedId: SSH_TARGET.id, syncSecrets: false },
        secrets,
        dark: theme.dark
      })
      const transfer = new TransferPage(page)
      await transfer.goto()
      await transfer.enter({ code: 'share', type: 'regex', payload: 'dagu-transfer-share:no-file' })

      await expect(page.locator('html')).toHaveClass(theme.dark ? /dark/ : /^(?!.*dark)/)
      await expect(transfer.rows).toHaveCount(3)
      await shot(page, `transfer-list-${theme.name}`)

      await transfer.enter({ code: 'setup', type: 'text', payload: '快传配置' })
      await page.getByRole('button', { name: '添加 SSH 服务器' }).click()
      await page.locator('.target-form [data-field="name"]').fill('新建服务器')
      await expect(page.locator('.config-panel')).toHaveCSS('background-color', theme.surface)
      await expect(page.locator('.config-card').first()).toHaveCSS('background-color', theme.dark ? 'rgb(65, 75, 86)' : 'rgb(249, 250, 251)')
      await expect(page.locator('.target-form [data-field="password"]')).toHaveCSS('background-color', theme.surface)
      await expect(page.locator('.target-form .primary-button')).toHaveCSS('color', theme.onPrimary)
      await shot(page, `transfer-setup-${theme.name}`)
    })
  })
}
