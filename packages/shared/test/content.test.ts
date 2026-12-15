import { describe, expect, it } from 'vitest'
import { blobImageMarkdown, extractQuireBlobIds, replaceQuireBlobIds, titleFrom, createConflictCopy, hasItemConflict, buildPairingUrl, buildStreamEntries, composeStackText, detectContentType, markdownToPlainText,
  markdownToRichHtml, parsePairingInput, type QuireItem, type QuireStack } from '../src/index.js'
import { extractMetadata, metadata, publicUrl } from '../src/server/metadata.js'

const item = (changes: Partial<QuireItem> = {}): QuireItem => ({
  id: 'i', type: 'text', title: '', content: '正文', meta: {}, orderIndex: 0, stackId: null,
  createdAt: 1, updatedAt: 1, sortAt: 1, version: 1, deletedAt: null, ...changes,
})
const stack = (changes: Partial<QuireStack> = {}): QuireStack => ({
  id: 's', title: '主题', pinnedAt: null, createdAt: 1, updatedAt: 1, sortAt: 2, version: 1, deletedAt: null, ...changes,
})
describe('capture', () => {
  it.each([
    [' <!DOCTYPE html>\n<html>', 'h5'], ['<HTML lang="zh">', 'h5'], ['<style>.a{}</style><main/>', 'h5'],
    ['<p>demo</p><script defer>demo()</script>', 'h5'], ['提到 <div>，就好。', 'text'],
    ['x <script> alone', 'text'], [' https://example.com/路径?q=1 ', 'link'],
    ['https://a.test more', 'text'], ['ftp://a.test', 'text'], ['https://', 'text'],
    [{ name: 'index.HTM', type: '' }, 'h5'], [{ file: { name: 'note.HTML', type: 'image/png' } }, 'image'],
    [{ file: { name: 'notes.pdf' }, text: 'https://a.test' }, 'file'], [{ text: 'Markdown' }, 'text'],
  ] as const)('detects %j', (input, expected) => expect(detectContentType(input)).toBe(expected))
})
describe('copy formats', () => {
  it('preserves code literally and separates Chinese paragraphs', () => {
    const md = '# 开始\n\n这是**重点**，保留 `a_*#`。\n\n~~~js\n# * _\n  1 + 2\n~~~'
    expect(markdownToPlainText(md)).toBe('开始\n\n这是重点，保留 a_*#。\n\n# * _\n  1 + 2')
    expect(markdownToRichHtml(md)).toContain('<pre><code># * _\n  1 + 2</code></pre>')
  })
  it('formats lists, quotations, references, strikethrough and semantic headings', () => {
    const md = '### 标题\n\n> *引用*与~~删去~~\n\n3. [文档][x]\n4. 结束\n\n- abc\n\n---\n\n[x]: https://a.test'
    expect(markdownToPlainText(md)).toBe('标题\n\n引用与删去\n\n3. 文档 (https://a.test)\n4. 结束\n\n• abc\n\n——')
    const rich = markdownToRichHtml(md)
    for (const tag of ['<h3>标题</h3>', '<blockquote>', '<em>引用</em>', '<del>删去</del>',
      '<ol start="3">', '<ul>', '<li>', '<hr>', '<a href="https://a.test">文档</a>']) expect(rich).toContain(tag)
  })
  it('escapes markup and supports only safe links in rich output', () => {
    const rich = markdownToRichHtml('<b>文字</b>\n\n[链接](javascript:void)\n\n`<#*_>`')
    expect(rich).toContain('&lt;b&gt;文字&lt;/b&gt;')
    expect(rich).toContain('<code>&lt;#*_&gt;</code>')
    expect(rich).not.toContain('href=')
  })
  it('copies visible text and links by block order without modifying the input', () => {
    const items = [item({ orderIndex: 2, content: '**末尾**' }), item({ type: 'file' }), item({ type: 'image' }),
      item({ type: 'h5' }), item({ type: 'link', meta: { url: 'https://a.test' } }), item({ deletedAt: 1 })]
    expect(composeStackText(items, 'markdown')).toBe('https://a.test\n\n**末尾**')
    expect(composeStackText(items, 'plain')).toBe('https://a.test\n\n末尾')
    expect(composeStackText(items, 'rich')).toBe('<p><a href="https://a.test">https://a.test</a></p>\n\n<p><strong>末尾</strong></p>')
    expect(items[0].orderIndex).toBe(2)
  })
})
describe('stream', () => {
  const blocks = [item({ id: 'file', type: 'file', stackId: 's', meta: { filename: 'Notes.PDF' }, orderIndex: 2 }),
    item({ id: 'link', type: 'link', stackId: 's', meta: { url: 'https://site.test' } }),
    item({ id: 'i', title: '标题', sortAt: 5 }), item({ id: 'gone', deletedAt: 0 })]
  const stacks = [stack(), stack({ id: 'p', pinnedAt: 0 }), stack({ id: 'p2', pinnedAt: 4 }), stack({ id: 'old', deletedAt: 0 })]
  const ids = (q = '', filter: 'all' | 'file' | 'image' = 'all') => buildStreamEntries(blocks, stacks, q, filter).map(e => e.kind === 'item' ? e.item.id : e.stack.id)
  it('sorts pinned before chronological entries including pin timestamp zero', () => expect(ids()).toEqual(['p2', 'p', 'i', 's']))
  it('matches nested filenames and URLs, titles and text', () => {
    expect(ids('PDF', 'file')).toEqual(['s'])
    expect(ids('PDF', 'image')).toEqual([])
    expect(ids('SITE.TEST')).toEqual(['s'])
    expect(ids('标题')).toEqual(['i'])
    expect(ids('正文')).toEqual(['i', 's'])
    expect(ids('主题', 'file')).toEqual(['s'])
    expect(buildStreamEntries(blocks, stacks, 'pdf')[0]).toMatchObject({ kind: 'stack', items: [{ id: 'link' }, { id: 'file' }] })
  })
})
describe('conflict copies', () => {
  it('requires an older version with different content or a concurrent deletion', () => {
    const stored = item({ version: 2 })
    expect(hasItemConflict(stored, item({ content: '新稿' }), 1)).toBe(true)
    expect(hasItemConflict(stored, item({ content: '新稿' }), 2)).toBe(false)
    expect(hasItemConflict(stored, item(), 1)).toBe(false)
    expect(hasItemConflict({ ...stored, deletedAt: 10 }, item(), 1)).toBe(true)
  })
  it('creates a new visible item and preserves the losing edit and its metadata', () => {
    const draft = item({ content: '别丢', meta: { filename: '初稿.md' } })
    const copy = createConflictCopy(draft, 'phone', 120)
    expect(copy.id).not.toBe(draft.id)
    expect(copy).toMatchObject({ content: '别丢', version: 1, deletedAt: null, sortAt: 120,
      meta: { filename: '初稿.md', conflictOf: draft.id, sourceDevice: 'phone' } })
    expect(draft.meta).toEqual({ filename: '初稿.md' })
  })
})
describe('pairing', () => {
  it('round-trips web and deep links, subpaths and raw codes', () => {
    const base = 'https://quire.example/sub'
    const expected = { serverUrl: base, code: 'A12BCD' }
    expect(parsePairingInput(buildPairingUrl(base + '/', expected.code))).toEqual(expected)
    expect(parsePairingInput('quire://connect?' + new URLSearchParams({ code: 'a12bcd', server: base }))).toEqual(expected)
    expect(parsePairingInput(' a12bcd ')).toEqual({ code: 'A12BCD' })
  })
  it.each(['', '12345', 'https://a.test/?pair=x', 'quire://other?code=ABCDEF', 'quire://connect?server=file:///&code=ABCDEF',
    'https://user:password@a.test/?pair=ABCDEF'])('rejects invalid input %s', s => expect(parsePairingInput(s)).toBeNull())
})
describe('URL metadata', () => {
  it('validates each redirect and extracts the final HTML title', async () => {
    const urls: string[] = []
    const result = await metadata('https://docs.example/start', async url => {
      urls.push(url.href)
      return url.pathname === '/start' ? new Response(null, { status: 302, headers: { location: '/article' } }) :
        new Response('<title>好标题</title>')
    })
    expect(urls).toEqual(['https://docs.example/start', 'https://docs.example/article'])
    expect(result).toMatchObject({ url: 'https://docs.example/article', title: '好标题', siteName: 'docs.example' })
    await expect(metadata('https://docs.example/start', async () =>
      new Response(null, { status: 302, headers: { location: 'http://localhost' } }))).rejects.toMatchObject({ status: 400 })
  })
  it('decodes entities, prefers Open Graph, and resolves relative favicons', () => {
    expect(extractMetadata('<TITLE>Hello</TITLE><meta content="A &amp; B" property="og:title"><meta property="og:site_name" content="News"><link href="/a.ico" rel="shortcut icon">', new URL('https://a.test/post'))).toEqual({
      url: 'https://a.test/post', title: 'A & B', siteName: 'News', favicon: 'https://a.test/a.ico',
    })
  })
  it.each(['http://localhost', 'http://10.0.0.1', 'http://[::1]', 'http://[fc00::1]', 'http://[::ffff:127.0.0.1]',
    'http://[fe80::10]', 'http://169.254.169.254', 'file:///tmp/x'])('rejects a nonpublic destination %s', s => expect(() => publicUrl(s)).toThrow())
})

describe('embedded card images', () => {
  const image = '![图 "一"](quire-blob://local-a)'
  const other = '![](quire-blob://local-ab)'
  it('rewrites only image destinations, once per distinct blob, outside code', () => {
    const literal = '\x60' + image + '\x60\n\n[链接](quire-blob://local-a)'
    const md = [image, other, image, literal].join('\n\n')
    expect(extractQuireBlobIds(md)).toEqual(['local-a', 'local-ab'])
    expect(replaceQuireBlobIds(md, new Map([['local-a', 'remote']]))).toBe(
      [image.replace('local-a', 'remote'), other, image.replace('local-a', 'remote'), literal].join('\n\n'))
  })
  it('preserves the spelling of alt text, angle brackets, and a title mentioning the same URI', () => {
    const md = '![local_a quire-blob://local-a](<quire-blob://local-a> "quire-blob://local-a")'
    expect(replaceQuireBlobIds(md, new Map([['local-a', 'remote']]))).toBe(
      '![local_a quire-blob://local-a](<quire-blob://remote> "quire-blob://local-a")')
  })
  it('uses readable titles and escapes hostile filenames in generated Markdown', () => {
    const md = blobImageMarkdown('abc', 'a](![evil](bad))\\b.png')
    expect(extractQuireBlobIds(md)).toEqual(['abc'])
    expect(titleFrom(md)).toBe('a](![evil](bad))\\b.png')
    expect(titleFrom(image + '\n\n## 旅行')).toBe('旅行')
    expect(titleFrom(other)).toBe('图文手记')
  })
  it('exports formatted text and safe resolved images, with alt text as fallback', () => {
    const md = '**正文**\n\n' + image
    expect(markdownToPlainText(md)).toBe('正文\n\n图 "一"')
    expect(composeStackText([item({ content: md })], 'plain', { omitBlobImages: true })).toBe('正文')
    expect(composeStackText([item({ content: image + '\n\n' + other })], 'plain', { omitBlobImages: true })).toBe('')
    const fallback = '<p><strong>正文</strong></p>\n\n<p>图 &quot;一&quot;</p>'
    expect(markdownToRichHtml(md)).toBe(fallback)
    for (const url of [undefined, 'javascript:alert(1)', 'data:text/html;base64,AAAA'])
      expect(markdownToRichHtml(md, { resolveImage: () => url })).toBe(fallback)
    expect(markdownToRichHtml(md, { resolveImage: src => src.endsWith('local-a') ? 'data:image/png;base64,AQ==' : undefined }))
      .toContain('<p><img src="data:image/png;base64,AQ==" alt="图 &quot;一&quot;"></p>')
    expect(markdownToRichHtml(md, { resolveImage: () => 'https://a.test/?x=1&y=2' })).toContain('x=1&amp;y=2')
  })
})
