import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { strToU8, zipSync } from 'fflate'
import * as XLSX from 'xlsx'

export async function checkPreviews(browser, origin) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 } })
  try {
    const page = await ctx.newPage()
    page.setDefaultTimeout(9000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(origin)
    const dialog = page.getByRole('dialog')
    async function open(name, buffer, mimeType = 'application/octet-stream') {
      await page.locator('.composer input[type=file][multiple]').setInputFiles({ name, mimeType, buffer: Buffer.from(buffer) })
      assert.equal(await page.locator('.capture-mode').count(), 0)
      await page.getByRole('button', { name: '保存卡片' }).click()
      const card = page
        .locator('article.item-card')
        .filter({ has: page.getByRole('button', { name: new RegExp(name) }) })
        .first()
      await card.getByRole('button', { name: '预览', exact: true }).click()
      await dialog.waitFor()
      return card
    }
    const close = () => dialog.getByRole('button', { name: '关闭' }).click()
    const word = zipSync({
      '[Content_Types].xml': strToU8(
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      '_rels/.rels': strToU8(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      ),
      'word/document.xml': strToU8(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:rPr><w:b/></w:rPr><w:t>原稿</w:t></w:r></w:p></w:body></w:document>',
      ),
    })
    await open('手稿.docx', word)
    const doc = dialog.locator('iframe[title="Word 文档预览"]')
    await doc.contentFrame().locator('strong').filter({ hasText: '原稿' }).waitFor()
    assert.equal(await doc.getAttribute('sandbox'), '')
    assert.match(await doc.contentFrame().locator('meta[http-equiv]').getAttribute('content'), /default-src 'none'/)
    await close()
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['首页']]), '目录')
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['乙页']]), '第二表')
    await open('工作簿.xlsx', XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }))
    await dialog.getByRole('cell', { name: '首页' }).waitFor()
    await dialog.getByRole('button', { name: '第二表' }).click()
    await dialog.getByRole('cell', { name: '乙页' }).waitFor()
    await close()
    await open('目录.zip', zipSync({ 'folder/稿.txt': strToU8('甲乙') }))
    await dialog.getByText('folder/稿.txt').waitFor()
    await dialog.getByText('6 B', { exact: true }).waitFor()
    await close()
    const pdf = await page.pdf()
    await open('实页.pdf', pdf)
    const viewer = dialog.locator('iframe[title="PDF 预览"]')
    await viewer.waitFor()
    assert.equal(
      await viewer.evaluate(async (node) => (await fetch(node.src)).headers.get('content-type')),
      'application/pdf',
    )
    await dialog.getByRole('button', { name: '用系统应用打开' }).waitFor()
    await close()
    await open(
      '插图.svg',
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 20"><title>图</title><rect width="30" height="20"/></svg>',
      ),
    )
    const img = dialog.getByRole('img', { name: '插图.svg' })
    await img.waitFor()
    assert.equal(
      await img.evaluate(async (node) => {
        await node.decode()
        return node.naturalWidth > 0
      }),
      true,
    )
    await close()
    await open('脚本.tsx', Buffer.from('const element = <p>读源码</p>'))
    await dialog.getByText('const element = <p>读源码</p>', { exact: true }).waitFor()
    await close()
    await open('坏稿.docx', Buffer.from('broken'))
    await dialog.getByRole('button', { name: '分享到其他应用' }).waitFor()
    await close()
    const bytes = Buffer.from([0, 128, 255, 1])
    const unknown = await open('原件.pages', bytes)
    await dialog.getByText('PAGES', { exact: true }).waitFor()
    for (const name of ['用系统应用打开', '分享到其他应用', '导出原件']) {
      await dialog.getByRole('button', { name, exact: true }).and(dialog.locator('button:enabled')).waitFor()
    }
    const saving = page.waitForEvent('download')
    await dialog.getByRole('button', { name: '导出原件' }).click()
    const file = await saving
    assert.equal(file.suggestedFilename(), '原件.pages')
    assert.deepEqual(await readFile(await file.path()), bytes)
    await close()
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data) => {
          const file = data.files[0]
          window.shared = [file.name, [...new Uint8Array(await file.arrayBuffer())]]
        },
      })
    })
    await unknown.getByRole('button', { name: '分享', exact: true }).click()
    await page.waitForFunction(() => window.shared)
    assert.deepEqual(await page.evaluate(() => window.shared), ['原件.pages', [...bytes]])
    assert.equal(
      await page.locator('.actions').evaluateAll((rows) =>
        rows.every((row) =>
          [...row.querySelectorAll('button')].every((button) => {
            const { left, right, bottom } = button.getBoundingClientRect()
            return left >= 0 && right <= innerWidth && bottom <= row.getBoundingClientRect().bottom + 1
          }),
        ),
      ),
      true,
    )
    const html = Buffer.from('\ufeff<!doctype html><title>保留原件</title><p>笔记</p>')
    await page
      .locator('.composer input[type=file][multiple]')
      .setInputFiles({ name: '稿.html', mimeType: 'text/html', buffer: html })
    await page.getByRole('button', { name: '保存卡片' }).click()
    const h5 = page.locator('article.item-card').filter({ hasText: '稿.html' })
    await h5.getByRole('button', { name: '分享', exact: true }).click()
    await page.waitForFunction(() => window.shared?.[0] === '稿.html')
    assert.deepEqual(await page.evaluate(() => window.shared[1]), [...html])
    assert.deepEqual(errors, [])
  } finally {
    await ctx.close()
  }
}
