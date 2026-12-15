import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { checkPreviews } from './live-preview.mjs'
import { createQuireServer } from '../../server-node/dist/server.js'

const data = await mkdtemp(join(tmpdir(), 'quire-live-'))
const engine = process.argv[2] || 'node'
async function start() {
  if (engine === 'cloudflare') {
    const config = new URL('../../server-cloudflare/wrangler.toml', import.meta.url)
    const { createTestHarness } = createRequire(config)('wrangler')
    const worker = createTestHarness({
      workers: [
        {
          configPath: fileURLToPath(config),
          vars: {
            QUIRE_ALLOW_PUBLIC_WORKSPACES: 'true',
            QUIRE_MAX_BLOB_BYTES: '8192',
          },
        },
      ],
    })
    try {
      const { url } = await worker.listen()
      const { DB } = await worker.getWorker().getEnv()
      const sql = await readFile(new URL('migrations/0001_init.sql', config), 'utf8')
      await DB.batch(
        sql
          .split(';')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => DB.prepare(s)),
      )
      return { origin: url.origin, close: () => worker.close() }
    } catch (e) {
      await worker.close()
      throw e
    }
  }
  const node = createQuireServer({
    QUIRE_DATA_DIR: data,
    QUIRE_ALLOW_PUBLIC_WORKSPACES: 'true',
    QUIRE_MAX_BLOB_BYTES: '8192',
  })
  node.http.listen(0, '127.0.0.1')
  await once(node.http, 'listening')
  return { origin: 'http://127.0.0.1:' + node.http.address().port, close: () => node.close() }
}
const server = await start()
let browser
try {
  const { origin } = server
  assert.equal(
    await (await fetch(origin)).text(),
    await readFile(new URL('../dist/index.html', import.meta.url), 'utf8'),
  )
  const chrome =
    process.env.CHROME_BIN ||
    [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
    ].find(existsSync)
  browser = await chromium.launch({ executablePath: chrome, headless: true })
  const desk = await browser.newContext({
    viewport: { width: 1280, height: 950 },
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const phone = await browser.newContext({ viewport: { width: 360, height: 780 } })
  const a = await desk.newPage(),
    b = await phone.newPage()
  for (const page of [a, b]) page.setDefaultTimeout(9000)
  const errors = []
  for (const page of [a, b]) page.on('pageerror', (e) => errors.push(e.message))
  // Measure on B's monotonic clock, between receipt of an ops frame and the matching DOM content.
  await b.addInitScript(() => {
    // Exercise the APIs missing in early iOS 15 WebViews using the production bundle.
    delete Array.prototype.at
    delete Array.prototype.findLast
    delete Object.hasOwn
    delete AbortSignal.timeout
    delete HTMLDialogElement.prototype.showModal
    window.samples = []
    const Socket = window.WebSocket
    window.WebSocket = class extends Socket {
      constructor(...args) {
        super(...args)
        this.addEventListener('message', (e) => {
          const m = JSON.parse(e.data)
          for (const op of m.ops ?? []) {
            const text = op.entity.content
            if (!text?.startsWith('Latency probe ') || document.body.innerText.includes(text)) continue
            const start = performance.now()
            const obs = new MutationObserver(() => {
              if (document.body.innerText.includes(text)) {
                obs.disconnect()
                window.samples.push(performance.now() - start)
              }
            })
            obs.observe(document.body, { subtree: true, childList: true, characterData: true })
          }
        })
      }
    }
  })
  const note = (page, text) =>
    page
      .locator('article.item-card')
      .filter({ has: page.getByRole('textbox', { name: '编辑手记' }).filter({ hasText: text }) })
  async function capture(page, text) {
    const input = page.getByRole('textbox', { name: '新建卡片' })
    await input.fill(text)
    await input.press('Enter')
    await page.waitForFunction(() => document.querySelector('textarea[aria-label="新建卡片"]').value === '')
  }
  await a.goto(origin)
  await a.getByRole('heading', { name: '我的手记.' }).waitFor()
  await a.locator('.demo').waitFor()
  assert.equal(await a.locator('main article').count(), 3)
  await a.getByRole('button', { name: '预览 等高线研究 · Contour Study' }).click()
  const frame = a.frameLocator('iframe[title="交互预览"]')
  await frame
    .locator('body')
    .evaluate(
      (body) =>
        body.ownerDocument.readyState === 'complete' ||
        new Promise((done) => window.addEventListener('load', done, { once: true })),
    )
  await frame.getByRole('button', { name: '旋转地形' }).click()
  await frame.locator('svg[style*="rotate(37deg)"]').waitFor()
  await a.getByRole('button', { name: '手机', exact: true }).click()
  assert.ok((await a.locator('iframe[title="交互预览"]').boundingBox()).width <= 390)
  await a.getByRole('button', { name: '关闭', exact: true }).click()
  await a.getByLabel('切换外观').click()
  await a.getByRole('button', { name: '深色', exact: true }).click()
  await a.reload()
  assert.equal(await a.locator('html').getAttribute('data-theme'), 'dark')
  await a.getByLabel('切换外观').click()
  await a.getByRole('button', { name: '浅色', exact: true }).click()
  await a.waitForFunction(
    () => getComputedStyle(document.querySelector('.composer')).backgroundColor === 'rgb(255, 255, 255)',
  )
  if (process.env.QUIRE_SCREENSHOT_DIR)
    await a.screenshot({ path: join(process.env.QUIRE_SCREENSHOT_DIR, 'desktop.png') })
  await a.setViewportSize({ width: 440, height: 800 })
  assert.equal(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  const composer = a.getByRole('textbox', { name: '新建卡片' })
  const draft = '第一行\n第二行\n第三行\n第四行'
  const initialHeight = (await composer.boundingBox()).height
  await composer.fill(draft)
  const expandedHeight = (await composer.boundingBox()).height
  assert.ok(expandedHeight > initialHeight, 'a multiline draft grows the input in the narrow Mac panel')
  assert.equal(await composer.evaluate(el => el.scrollHeight - el.clientHeight <= 1), true)

  const grip = a.getByRole('button', { name: '调整输入框高度' })
  const { x, y, width, height } = await grip.boundingBox()
  await a.mouse.move(x + width / 2, y + height / 2)
  await a.mouse.down()
  await a.mouse.move(x + width / 2, y + height / 2 - 84, { steps: 4 })
  await a.mouse.up()
  assert.ok((await composer.boundingBox()).height > expandedHeight + 60, 'dragging up enlarges the input')
  await grip.press('Home')
  assert.equal((await composer.boundingBox()).height, expandedHeight)
  assert.equal(await composer.inputValue(), draft)

  await a.setViewportSize({ width: 360, height: 420 })
  await composer.fill(Array.from({ length: 60 }, () => '检查长草稿的末尾').join('\n'))
  assert.ok(await composer.evaluate(el => el.scrollHeight > el.clientHeight), 'long drafts scroll inside the input')
  const save = await a.getByRole('button', { name: '保存卡片' }).boundingBox()
  assert.ok(save.y >= 54 && save.y + save.height <= 420, 'the save button stays in view')
  assert.equal(await a.evaluate(() => document.querySelector('.main-composer').getBoundingClientRect().top >= 54), true)
  await composer.fill('')
  assert.ok((await composer.boundingBox()).height <= initialHeight + 2, 'clearing the draft restores compact height')

  await a.setViewportSize({ width: 1280, height: 950 })
  await a.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
  const emptyDesktopHeight = (await composer.boundingBox()).height
  await grip.click()
  assert.ok((await composer.boundingBox()).height > emptyDesktopHeight, 'clicking the grip expands the input')
  await composer.fill('输入法候选')
  await composer.dispatchEvent('compositionstart')
  await composer.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true })
  await composer.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: false })
  assert.equal(await composer.inputValue(), '输入法候选')
  assert.equal(await a.locator('main article').count(), 3)
  await composer.dispatchEvent('compositionend')
  await composer.press('Shift+Enter')
  assert.ok((await composer.inputValue()).includes('\n'))
  await capture(a, 'Local before pairing')
  assert.equal((await composer.boundingBox()).height, emptyDesktopHeight, 'saving returns to auto height')
  await a
    .locator('.composer input[type=file][multiple]')
    .setInputFiles({ name: '离线.txt', mimeType: 'text/plain', buffer: Buffer.from('persisted local bytes') })
  await composer.press('Enter')
  await a.getByRole('button', { name: /离线.txt/ }).waitFor()
  // A host that rejects multipart must still accept a pending attachment and resume sync.
  await a.route('**/api/blobs', async (route) => {
    if (route.request().headers()['content-type']?.startsWith('multipart/form-data')) {
      await route.fulfill({ status: 400, json: { error: 'Invalid multipart body' } })
    } else {
      await route.continue()
    }
  })
  const queuedUpload = a.waitForRequest(req => req.method() === 'POST' && new URL(req.url()).pathname === '/api/blobs')
  await a.getByRole('button', { name: '本地模式' }).click()
  await a.getByRole('button', { name: '创建公开体验工作区' }).click()
  const uploaded = await queuedUpload
  assert.equal(uploaded.headers()['content-type'], 'application/octet-stream')
  assert.equal(uploaded.headers()['x-quire-mime'], 'text/plain')
  assert.equal(uploaded.postDataBuffer()?.toString(), 'persisted local bytes')
  await a.getByRole('button', { name: /Live · 1 台设备/ }).click()
  const code = (await a.locator('.pair-code').innerText()).trim()
  assert.match(code, /^[A-Z0-9]{6}$/)
  assert.match(await a.getByAltText('扫码加入此工作区').getAttribute('src'), /^data:image\/png/)
  await a.getByRole('button', { name: '网页链接', exact: true }).click()
  const webLink = await a.evaluate(() => navigator.clipboard.readText())
  assert.equal(webLink, origin + '/?pair=' + code)
  await a.getByRole('button', { name: 'quire:// 链接' }).click()
  assert.match(await a.evaluate(() => navigator.clipboard.readText()), /^quire:\/\/connect\?/)
  await a.getByRole('button', { name: '关闭', exact: true }).click()
  // Same built PWA at a second origin, paired to the first origin by the advertised code.
  await b.goto(origin.replace('127.0.0.1', 'localhost') + '/?' + new URLSearchParams({ code, server: origin }))
  assert.equal(await b.getByLabel('配对码或链接').inputValue(), code)
  await b.getByRole('button', { name: '加入工作区', exact: true }).click()
  await b.getByRole('button', { name: /Live · 2 台设备/ }).waitFor()
  await note(b, 'Local before pairing').waitFor()
  assert.equal(await b.locator('.demo').count(), 0)
  assert.equal(await b.getByText('创作工具箱', { exact: true }).count(), 0)
  const offlineFile = b.getByRole('button', { name: /离线.txt/ })
  await offlineFile.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await offlineFile.click()
  await b.getByRole('dialog').getByText('persisted local bytes', { exact: true }).waitFor()
  await b.getByRole('button', { name: '关闭', exact: true }).click()
  async function paste(page, text) {
    await page.getByRole('textbox', { name: '新建卡片' }).evaluate((el, text) => {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, text)
  }
  const navs = []
  b.on('framenavigated', (f) => {
    if (f === b.mainFrame()) navs.push(f.url())
  })
  const imageBytes = [...await readFile(new URL('../public/icon-192.png', import.meta.url))]
  async function pasteImage(target, name) {
    await target.evaluate((el, { name, imageBytes }) => {
      const data = new DataTransfer()
      data.items.add(new File([new Uint8Array(imageBytes)], name, { type: 'image/png' }))
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
    }, { name, imageBytes })
  }
  async function decoded(card, name) {
    const img = card.getByRole('img', { name, exact: true })
    await img.waitFor()
    assert.ok(await img.evaluate(async el => { await el.decode(); return el.naturalWidth === 192 }))
  }
  const countBeforePaste = await a.locator('article.item-card').count()
  await pasteImage(a.locator('body'), '封面.png')
  assert.equal(await composer.evaluate(el => el === document.activeElement), true)
  await composer.fill('## 海边手记')
  await pasteImage(composer, '午后.png')
  assert.equal(await a.locator('.staged-files img').count(), 2)
  assert.equal(await a.locator('article.item-card').count(), countBeforePaste)
  await composer.press('Enter')
  const richId = await note(a, '海边手记').getAttribute('data-item-id')
  const mixed = a.locator('[data-item-id="' + richId + '"]'), peerMixed = b.locator('[data-item-id="' + richId + '"]')
  for (const name of ['封面.png', '午后.png']) await decoded(peerMixed, name)
  assert.equal(await peerMixed.getByRole('heading', { name: '海边手记' }).count(), 1)
  assert.equal(await mixed.getAttribute('data-item-id'), await peerMixed.getAttribute('data-item-id'))
  const writing = mixed.getByRole('textbox', { name: '编辑手记' })
  await writing.focus()
  await writing.press('Control+End')
  await writing.press('Enter')
  await pasteImage(writing, '傍晚.png')
  await decoded(peerMixed, '傍晚.png')
  await a.keyboard.type('sunset')
  await note(b, 'sunset').waitFor()
  assert.equal(await mixed.getByText('另一端已更新').count(), 0)
  assert.equal(await b.locator('article.item-card').count(), countBeforePaste + 1)
  await mixed.getByRole('button', { name: '富文本', exact: true }).click()
  await a.locator('.toast').waitFor()
  assert.equal(await a.locator('.toast').textContent(), '已复制富文本', JSON.stringify(errors))
  const copied = await a.evaluate(async () => {
    const html = await (await (await navigator.clipboard.read())[0].getType('text/html')).text()
    const doc = new DOMParser().parseFromString(html, 'text/html')
    return { heading: doc.querySelector('h2')?.textContent, imgs: [...doc.images].map(i => i.getAttribute('src')) }
  })
  assert.equal(copied.heading, '海边手记')
  assert.equal(copied.imgs.length, 3)
  assert.deepEqual(copied.imgs, Array(3).fill('data:image/png;base64,' + Buffer.from(imageBytes).toString('base64')))
  const previewButton = peerMixed.getByRole('button', { name: '预览 傍晚.png' })
  await previewButton.evaluate(el => el.scrollIntoView({ block: 'center' }))
  await previewButton.click()
  await decoded(b.getByRole('dialog'), '傍晚.png')
  for (const name of ['复制原图', '分享', '导出'])
    await b.getByRole('dialog').getByRole('button', { name, exact: true }).waitFor()
  await b.getByRole('dialog').getByRole('button', { name: '关闭' }).click()
  await writing.scrollIntoViewIfNeeded()
  await writing.evaluate((el, bytes) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], '拖入.png', { type: 'image/png' }))
    const rect = el.getBoundingClientRect()
    el.dispatchEvent(new DragEvent('drop', {
      bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 8, clientY: rect.top + 8,
    }))
  }, imageBytes)
  assert.equal(await a.locator('.staged-files').count(), 0, 'dropping into the editor must bypass the composer')
  await decoded(mixed, '拖入.png')
  await decoded(peerMixed, '拖入.png')
  const inserted = mixed.locator('.inline-image').filter({ has: a.getByRole('img', { name: '拖入.png' }) })
  await inserted.hover()
  await inserted.getByRole('button', { name: '删除', exact: true }).click()
  await peerMixed.getByRole('img', { name: '拖入.png' }).waitFor({ state: 'detached' })
  assert.deepEqual(navs, [])
  console.log('Two staged images and a pasted inline edit rendered on the paired browser. Rich clipboard contained all three originals.')
  for (let n = 1; n <= 5; n++) {
    await capture(a, 'Latency probe ' + n)
    await note(b, 'Latency probe ' + n).waitFor()
  }
  const latencies = await b.evaluate(() => window.samples)
  assert.equal(latencies.length, 5)
  assert.ok(
    latencies.every((ms) => ms < 200),
    JSON.stringify(latencies),
  )
  console.log('Five WS ops-to-visible-DOM receipts (ms):', latencies.map((n) => n.toFixed(1)).join(', '))
  const first = note(a, 'Latency probe 1')
  const edit = first.getByRole('textbox', { name: '编辑手记' })
  await edit.fill('Edited from desktop')
  await a.keyboard.press('Tab')
  await note(b, 'Edited from desktop').waitFor()
  await a.getByRole('button', { name: '多选卡片' }).click()
  for (const text of ['Edited from desktop', 'Latency probe 2'])
    await note(a, text).getByRole('button', { name: '选择卡片' }).click()
  await a.getByRole('button', { name: '叠成主题卡' }).click()
  await b.locator('.stack-open').waitFor()
  await b.locator('.stack-open').click()
  await b.getByRole('dialog').getByText('Edited from desktop', { exact: true }).waitFor()
  await b.getByRole('dialog').getByText('Latency probe 2', { exact: true }).waitFor()
  await a.locator('.stack-open').click()
  const aside = a.getByRole('dialog')
  async function serverSnapshot() {
    return a.evaluate(async () => {
      const db = await new Promise((resolve) => {
        const req = indexedDB.open(localStorage.getItem('quire-active-notebook') ?? 'quire-notebook')
        req.onsuccess = () => resolve(req.result)
      })
      const state = await new Promise((resolve) => {
        const q = db.transaction('syncState').objectStore('syncState').get('workspace')
        q.onsuccess = () => resolve(q.result)
      })
      db.close()
      const response = await fetch(state.credentials.serverUrl + '/api/sync/snapshot?since=0', {
        headers: { Authorization: 'Bearer ' + state.credentials.token },
      })
      return response.json()
    })
  }
  async function serverStackSort() {
    return (await serverSnapshot()).stacks.find((s) => s.deletedAt === null).sortAt
  }
  const sortBefore = await serverStackSort()
  const before = await aside.locator('.block .tiptap').allTextContents()
  await aside.getByRole('button', { name: '下移' }).first().click()
  await b.waitForFunction(
    (expected) => document.querySelector('dialog .block .tiptap').textContent === expected,
    before[1],
  )
  assert.equal(await serverStackSort(), sortBefore)
  await aside.getByRole('textbox', { name: '追加到主题卡' }).fill('Appended inside')
  await aside.getByRole('textbox', { name: '追加到主题卡' }).press('Enter')
  await b.getByRole('dialog').getByText('Appended inside', { exact: true }).waitFor()
  assert.ok((await serverStackSort()) > sortBefore)
  for (const page of [a, b]) await page.getByRole('button', { name: '关闭', exact: true }).click()
  assert.deepEqual(navs, [])
  // A focused source draft survives another device's edit and can be retained as a separate card.
  const remoteTarget = note(a, 'Latency probe 3')
  await remoteTarget.hover()
  await remoteTarget.getByRole('button', { name: '编辑 Markdown 源码' }).click()
  const source = a.getByRole('textbox', { name: 'Markdown 源码' })
  await source.focus()
  const bEdit = note(b, 'Latency probe 3').getByRole('textbox', { name: '编辑手记' })
  await bEdit.fill('Remote revision')
  await b.keyboard.press('Tab')
  await a.getByRole('button', { name: '加载最新' }).waitFor()
  assert.equal(await source.inputValue(), 'Latency probe 3')
  await source.fill('My protected draft')
  await a.getByRole('button', { name: '保留我的版本' }).click()
  await b.getByText('冲突副本 ×').waitFor()
  await note(b, 'My protected draft').waitFor()
  await note(b, 'Remote revision').waitFor()
  // Verify the service worker shell, IndexedDB and outbox across an actual offline reload.
  await b.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await b.waitForFunction(() => !!navigator.serviceWorker.controller)
  await phone.setOffline(true)
  await b.reload({ waitUntil: 'domcontentloaded' })
  await note(b, 'Remote revision').waitFor()
  for (const name of ['封面.png', '午后.png', '傍晚.png']) await decoded(peerMixed, name)
  await capture(b, 'Sent after offline reload')
  await note(b, 'Sent after offline reload').waitFor()
  assert.equal(await note(a, 'Sent after offline reload').count(), 0)
  await phone.setOffline(false)
  await note(a, 'Sent after offline reload').waitFor()
  assert.ok(await b.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (process.env.QUIRE_SCREENSHOT_DIR)
    await b.screenshot({ path: join(process.env.QUIRE_SCREENSHOT_DIR, 'mobile.png') })
  await paste(a, '<!doctype html><html><title>Paste widget</title><p>HTML body</p></html>')
  const htmlCard = b.locator('.item-card').filter({ has: b.getByRole('heading', { name: 'Paste widget' }) })
  await htmlCard.getByRole('button', { name: '导出 HTML' }).waitFor()
  const link = 'https://example.org/'
  const lookup = a.waitForRequest((r) => new URL(r.url()).pathname === '/api/meta/url')
  await paste(a, link)
  assert.equal(new URL((await lookup).url()).searchParams.get('url'), link)
  const linkCard = a.locator('.item-card').filter({ has: a.getByRole('button', { name: '复制链接' }) })
  await linkCard.getByRole('button', { name: '复制链接' }).click()
  await a.getByText('已复制链接', { exact: true }).waitFor()
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), link)
  await capture(a, '## Export title\n\n**bold**')
  const richCard = note(a, 'Export title')
  await richCard.getByRole('button', { name: '纯文本', exact: true }).click()
  await a.getByText('已复制纯文本', { exact: true }).waitFor()
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), 'Export title\n\nbold')
  await richCard.getByRole('button', { name: 'Markdown', exact: true }).click()
  await a.getByText('已复制 Markdown', { exact: true }).waitFor()
  assert.equal(await a.evaluate(() => navigator.clipboard.readText()), '## Export title\n\n**bold**')
  await richCard.getByRole('button', { name: '富文本', exact: true }).click()
  await a.getByText('已复制富文本', { exact: true }).waitFor()
  assert.ok(await a.evaluate(async () => (await navigator.clipboard.read())[0].types.includes('text/html')))
  await a.keyboard.press('/')
  await a.getByRole('textbox', { name: '搜索内容' }).fill('Export title')
  assert.equal(await a.locator('main article').count(), 1)
  await a.keyboard.press('Escape')
  await a.getByRole('button', { name: '图片/文件', exact: true }).click()
  assert.equal(await a.locator('main .note-editor').count(), 0)
  await a.getByRole('button', { name: '全部', exact: true }).click()
  await a
    .locator('.composer input[type=file][multiple]')
    .setInputFiles({ name: 'large.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(9000, 1) })
  await composer.press('Enter')
  await a.getByText('超过同步上限 · 仅本机', { exact: true }).waitFor()
  await capture(a, 'Queued after large file')
  await note(b, 'Queued after large file').waitFor()
  const big = a.locator('.item-card').filter({ has: a.getByRole('button', { name: /large.bin/ }) })
  await big
    .locator('input[type=file]')
    .setInputFiles({ name: 'replaced.txt', mimeType: 'text/plain', buffer: Buffer.from('smaller original') })
  await b.getByRole('button', { name: /replaced.txt/ }).click()
  await b.getByText('smaller original', { exact: true }).waitFor()
  await b.getByRole('button', { name: '关闭', exact: true }).click()
  // Browser file-drop event carries real PNG bytes; image export keeps those exact bytes.
  const image = await readFile(new URL('../public/icon-192.png', import.meta.url))
  await a.evaluate(
    (data) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([new Uint8Array(data)], 'fold.png', { type: 'image/png' }))
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }))
    },
    [...image],
  )
  await a.getByRole('button', { name: '图片卡', pressed: true }).waitFor()
  await composer.press('Enter')
  const photo = a.locator('.item-card').filter({ has: a.getByRole('img', { name: 'fold.png' }) })
  await b.getByRole('img', { name: 'fold.png' }).waitFor()
  await photo.getByRole('button', { name: '复制原图' }).click()
  await a.getByText('已复制原图', { exact: true }).waitFor()
  assert.ok(await a.evaluate(async () => (await navigator.clipboard.read())[0].types.includes('image/png')))
  const saving = a.waitForEvent('download')
  await photo.getByRole('button', { name: '导出', exact: true }).click()
  assert.deepEqual(await readFile(await (await saving).path()), image)
  await photo.getByRole('img', { name: 'fold.png' }).click()
  await a.getByRole('dialog').getByRole('img', { name: 'fold.png' }).waitFor()
  await a.getByRole('button', { name: '关闭', exact: true }).click()
  const stackCard = a.locator('.stack-card').first()
  await stackCard.getByLabel('更多操作').click()
  await stackCard.getByRole('button', { name: '置顶', exact: true }).click()
  await a.locator('.shelf .stack-card').waitFor()
  await capture(a, 'Drag into pinned stack')
  const moving = note(a, 'Drag into pinned stack')
  await moving.dragTo(stackCard, { sourcePosition: { x: 15, y: 12 } })
  await a.locator('.shelf .stack-open small').filter({ hasText: '4 个内容块' }).waitFor()
  await b.locator('.stack-open').click()
  await b.getByRole('dialog').getByText('Drag into pinned stack', { exact: true }).waitFor()
  const block = note(b, 'Drag into pinned stack')
  await block.getByLabel('更多操作').click()
  await block.getByRole('button', { name: '移出主题卡' }).click()
  await b.getByRole('button', { name: '关闭', exact: true }).click()
  await note(a, 'Drag into pinned stack').waitFor()
  await a.setViewportSize({ width: 1280, height: 1800 })
  // Drag from the actual content, including the image pixels and the sandboxed H5 thumbnail.
  for (const source of [
    photo.getByRole('img'),
    a.getByRole('button', { name: /replaced.txt/ }),
    a.getByRole('button', { name: '预览 Paste widget' }),
    linkCard.locator('.link-block'),
  ]) {
    await source.dragTo(stackCard)
    await source.waitFor({ state: 'detached' })
  }
  await a.setViewportSize({ width: 1280, height: 950 })
  await b.locator('.stack-open').click()
  const drawer = b.getByRole('dialog')
  const peerPhoto = drawer.locator('.item-card').filter({ has: b.getByRole('img', { name: 'fold.png' }) })
  const originalId = await peerPhoto.getAttribute('data-item-id')
  const uploads = []
  const trackUpload = req => { if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/blobs') uploads.push(req.url()) }
  b.on('request', trackUpload)
  await peerPhoto.getByLabel('更多操作').click()
  await peerPhoto.getByRole('button', { name: '添加文字' }).click()
  const converted = drawer.locator('[data-item-id="' + originalId + '"]')
  await decoded(converted.getByRole('textbox', { name: '编辑手记' }), 'fold.png')
  await b.waitForFunction(() => document.activeElement?.classList.contains('tiptap'))
  await b.keyboard.type('Original photo with a new caption')
  await b.getByRole('button', { name: /Live · 2 台设备/ }).waitFor()
  await a.locator('.stack-open').click()
  const convertedPeer = aside.locator('[data-item-id="' + originalId + '"]')
  await convertedPeer.getByRole('textbox', { name: '编辑手记' }).filter({ hasText: 'Original photo with a new caption' }).waitFor()
  await decoded(convertedPeer, 'fold.png')
  assert.equal(await convertedPeer.locator('.type-label').textContent(), '图文')
  assert.deepEqual(uploads, [])
  b.off('request', trackUpload)
  await aside.getByRole('button', { name: '关闭' }).click()
  await converted.getByLabel('更多操作').click()
  await converted.locator('details').getByRole('button', { name: '删除', exact: true }).click()
  await peerPhoto.waitFor({ state: 'detached' })
  await drawer.getByRole('textbox', { name: '追加到主题卡' }).evaluate((el, bytes) => {
    const transfer = new DataTransfer()
    transfer.items.add(new File([new Uint8Array(bytes)], 'drawer.png', { type: 'image/png' }))
    el.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }))
  }, [...image])
  await drawer.locator('.composer input[type=file][multiple]').setInputFiles({
    name: 'drawer.txt', mimeType: 'text/plain', buffer: Buffer.from('attached inside'),
  })
  await drawer.evaluate(el => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['dropped inside'], 'dropped.txt', { type: 'text/plain' }))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer }))
  })
  await drawer.getByRole('button', { name: '分别发送', pressed: true }).waitFor()
  await drawer.getByRole('button', { name: '保存卡片' }).click()
  await a.locator('.stack-open').click()
  await aside.getByRole('button', { name: /dropped.txt/ }).waitFor()
  await aside.getByRole('img', { name: 'drawer.png' }).waitFor()
  await aside.locator('.item-card').filter({ has: a.getByRole('img', { name: 'drawer.png' }) })
    .getByText('图片', { exact: true }).waitFor()
  await aside.getByRole('button', { name: /drawer.txt/ }).waitFor()
  assert.equal(await aside.getByRole('img', { name: 'fold.png' }).count(), 0)
  for (const page of [a, b]) await page.getByRole('button', { name: '关闭', exact: true }).click()
  const mobileComposer = b.locator('.main-composer')
  async function attachOnPhone(name) {
    const chooser = b.waitForEvent('filechooser')
    await mobileComposer.getByRole('button', { name: '添加附件' }).click()
    await (await chooser).setFiles({ name, mimeType: 'image/png', buffer: image })
    await mobileComposer.getByRole('button', { name: '图片卡', pressed: true }).waitFor()
  }
  await attachOnPhone('手机原图.png')
  const desktopPhoto = a.locator('.item-card').filter({ has: a.getByRole('img', { name: '手机原图.png' }) })
  assert.equal(await desktopPhoto.count(), 0)
  await mobileComposer.getByRole('button', { name: '保存卡片' }).click()
  await decoded(desktopPhoto, '手机原图.png')
  assert.equal(await desktopPhoto.locator('.type-label').textContent(), '图片')
  await desktopPhoto.getByRole('button', { name: '复制原图' }).waitFor()
  const photoId = await desktopPhoto.getAttribute('data-item-id')
  const original = (await serverSnapshot()).items.find(i => i.id === photoId)
  assert.equal(original.type, 'image')
  assert.ok(original.meta.blobId && !original.meta.blobId.startsWith('local-'))
  assert.deepEqual([original.meta.filename, original.meta.mimeType, original.meta.sizeBytes], ['手机原图.png', 'image/png', image.length])
  await attachOnPhone('配图.png')
  const mobileInput = mobileComposer.getByRole('textbox', { name: '新建卡片' })
  await mobileInput.fill('手机图文测试')
  await mobileComposer.getByRole('button', { name: '图文卡', pressed: true }).waitFor()
  await mobileComposer.getByRole('button', { name: '保存卡片' }).click()
  const desktopNote = note(a, '手机图文测试')
  await decoded(desktopNote, '配图.png')
  assert.equal(await desktopNote.locator('.type-label').textContent(), '图文')
  const noteId = await desktopNote.getAttribute('data-item-id')
  const rich = (await serverSnapshot()).items.find(i => i.id === noteId)
  assert.equal(rich.type, 'text')
  assert.match(rich.content, /^手机图文测试\n\n!\[配图\.png\]\(quire-blob:\/\/(?!local-)[\w-]+\)$/)
  console.log('360px attachment picker → desktop: image metadata and captioned inline image verified.')
  await a.getByRole('button', { name: /Live · 2 台设备/ }).click()
  await a.getByText('iPhone 快捷指令 / API 入库', { exact: true }).click()
  await a.getByRole('button', { name: '生成快捷指令专用令牌' }).click()
  const shortcutDevice = a.locator('.device').filter({ hasText: 'iPhone 快捷指令' })
  await shortcutDevice.getByText('iOS', { exact: true }).waitFor()
  await a.getByRole('button', { name: '复制地址' }).click()
  const intakeUrl = await a.evaluate(() => navigator.clipboard.readText())
  assert.equal(intakeUrl, origin + '/api/intake')
  await a.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('unavailable') } })
  await a.getByRole('button', { name: '复制 Bearer 令牌' }).click()
  await a.getByRole('button', { name: '已复制令牌' }).waitFor()
  const authorization = await a.evaluate(() => {
    delete navigator.clipboard.writeText
    return navigator.clipboard.readText()
  })
  const share = () => fetch(intakeUrl, { method: 'POST', headers: { authorization, 'content-type': 'text/plain' }, body: 'Shared via Shortcut' })
  assert.equal((await share()).status, 201)
  await note(b, 'Shared via Shortcut').waitFor()
  await shortcutDevice.getByRole('button', { name: '撤销' }).click()
  await shortcutDevice.waitFor({ state: 'detached' })
  assert.equal((await share()).status, 401)
  await a.getByRole('button', { name: '撤销' }).click()
  await b.getByRole('button', { name: '离线待同步' }).waitFor()
  await a.getByRole('button', { name: '连接工作区', exact: true }).click()
  await a.getByRole('button', { name: '创建公开体验工作区' }).click()
  await a.getByRole('heading', { name: '写下第一条手记' }).waitFor()
  await a.getByRole('button', { name: /Live · 1 台设备/ }).click()
  await a.getByRole('button', { name: '连接工作区', exact: true }).click()
  await a.getByRole('button', { name: /切换到/ }).click()
  await note(a, 'Queued after large file').waitFor()
  assert.deepEqual(errors, [])
  await checkPreviews(browser, origin)
  console.log(
    'PASS',
    engine,
    'real build, sandboxed Word, worksheet switching, ZIP, PDF, SVG, source code, original-byte sharing, 360px actions, H5 sandbox interaction, persisted theme, 440/360px layout, QR and link copy, cross-origin pairing, local note + blob migration, two-device create/edit/stack/reorder/append without reload, active draft resolution, offline reload/replay, HTML and URL paste, metadata request, three clipboard formats, image copy/export, file replacement and oversized recovery, dragging/unstacking, workspace switching, dedicated Shortcuts token, intake broadcast and device revocation. Browser:',
    browser.version(),
  )
} finally {
  await browser?.close()
  await server.close()
  await rm(data, { recursive: true, force: true })
}
