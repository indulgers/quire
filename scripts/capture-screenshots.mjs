import assert from 'node:assert/strict'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createQuireServer } from '../packages/server-node/dist/server.js'

const { chromium } = createRequire(new URL('../packages/app/package.json', import.meta.url))('playwright-core')
const out = fileURLToPath(new URL('../docs/screenshots/', import.meta.url))
const data = await mkdtemp(join(tmpdir(), 'quire-screens-'))
const server = createQuireServer({ QUIRE_DATA_DIR: data, QUIRE_ALLOW_PUBLIC_WORKSPACES: 'true' })
let browser
try {
  await mkdir(out, { recursive: true })
  server.http.listen(0, '127.0.0.1')
  await once(server.http, 'listening')
  const origin = 'http://127.0.0.1:' + server.http.address().port
  const executablePath = process.env.CHROME_BIN || [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium',
  ].find(existsSync)
  browser = await chromium.launch({ executablePath })
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 840 }, deviceScaleFactor: 2, colorScheme: 'light' })
  const phone = await browser.newPage({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light',
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36',
  })
  await desktop.goto(origin)
  await desktop.locator('.demo').waitFor()
  // Copy the real starter stack and H5 document before pairing clears the sample notebook.
  const sample = await desktop.evaluate(async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('quire-notebook'); r.onsuccess = () => resolve(r.result) })
    const read = name => new Promise(resolve => {
      const r = db.transaction(name).objectStore(name).getAll()
      r.onsuccess = () => resolve(r.result)
    })
    try { return { items: await read('items'), stacks: await read('stacks') } }
    finally { db.close() }
  })
  await desktop.locator('.sync-pill').click()
  await desktop.getByLabel('设备名称').fill('书桌上的 Mac')
  const bootstrap = desktop.waitForResponse(r => r.url().endsWith('/api/workspaces/bootstrap'))
  await desktop.getByRole('button', { name: '创建公开体验工作区' }).click()
  const { token } = await (await bootstrap).json()
  async function push(mutations) {
    const res = await fetch(origin + '/api/sync/push', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ clientOpId: crypto.randomUUID(), mutations }),
    })
    assert.equal(res.status, 200, await res.text())
  }
  const put = (op, entity) => ({ op, entity, baseVersion: 0 })
  const note = sample.items.find(item => !item.stackId && item.type === 'text')
  await push([...sample.stacks.map(s => put('upsert_stack', s)), ...sample.items.filter(i => i.id !== note.id).map(i => put('upsert_item', i))])
  note.content = '## 山脊线的颜色\n\n周五试印：保留暖灰色纸底，把最外圈的等高线再减淡一档。'
  await push([put('upsert_item', note)])
  await desktop.getByRole('button', { name: /Live · 1 台设备/ }).click()
  const code = await desktop.locator('.pair-code').innerText()
  await phone.goto(origin + '/?pair=' + code)
  await phone.getByLabel('设备名称').fill('随身的 Pixel')
  await phone.getByRole('button', { name: '加入工作区', exact: true }).click()
  await phone.getByRole('button', { name: /Live · 2 台设备/ }).waitFor()
  await desktop.getByRole('button', { name: '关闭', exact: true }).click()
  async function capture(page, name, selectors) {
    await page.evaluate(() => document.fonts.ready)
    for (const selector of selectors) {
      const box = await page.locator(selector).first().boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= page.viewportSize().width + 1 &&
        box.y >= 0 && box.y + Math.min(box.height, 42) <= page.viewportSize().height, name + ' ' + selector + ' ' + JSON.stringify(box))
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (name.startsWith('desktop')) {
      const box = await page.locator('.h5-thumb').boundingBox()
      assert.ok(box.y + 100 < 840, 'H5 illustration should be readable above the fold')
    }
    await page.mouse.move(1, 1)
    const png = await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' })
    assert.equal(png.readUInt32BE(16), page.viewportSize().width * 2)
    assert.equal(png.readUInt32BE(20), page.viewportSize().height * 2)
    console.log(name, png.readUInt32BE(16), png.readUInt32BE(20))
  }
  const cards = ['.wordmark', '.sync-pill', '.main-composer', '.stack-open', '.tiptap', '.h5-thumb']
  await desktop.frameLocator('.h5-thumb iframe').getByText('Contour Study', { exact: true }).waitFor()
  await capture(desktop, 'desktop-light', cards)
  await desktop.getByLabel('切换外观').click()
  await desktop.getByRole('button', { name: '深色', exact: true }).click()
  await desktop.waitForFunction(() => getComputedStyle(document.body).backgroundColor === 'rgb(17, 17, 19)')
  await capture(desktop, 'desktop-dark', cards)
  const composer = await phone.locator('.main-composer').boundingBox()
  assert.ok(Math.abs(composer.y + composer.height - 844) < 2)
  await capture(phone, 'mobile-light', cards)
  await desktop.getByLabel('切换外观').click()
  await desktop.getByRole('button', { name: '浅色', exact: true }).click()
  await desktop.setViewportSize({ width: 1040, height: 760 })
  await desktop.locator('.sync-pill').click()
  await desktop.locator('.device').filter({ hasText: '随身的 Pixel' }).waitFor()
  assert.match(await desktop.locator('.pair-code').innerText(), /^[A-Z2-9]{6}$/)
  await desktop.locator('.qr').evaluate(img => img.decode())
  const dialog = await desktop.getByRole('dialog').boundingBox()
  assert.ok(dialog.y >= 0 && dialog.y + dialog.height <= 760)
  await capture(desktop, 'pair-modal', ['.qr', '.pair-code', '.pair-links', '.device', '.shortcut-intake summary'])
} finally {
  await browser?.close()
  await server.close()
  await rm(data, { recursive: true, force: true })
}
