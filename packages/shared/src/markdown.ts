import { fromMarkdown } from 'mdast-util-from-markdown'
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough'
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough'
import type { Definition, RootContent } from 'mdast'
import type { QuireItem } from './types.js'
import { httpUrl } from './content.js'
import { quireBlobId } from './blobImages.js'

export { blobScheme, blobImageMarkdown, quireBlobId, extractQuireBlobIds, replaceQuireBlobIds } from './blobImages.js'

type ImageOptions = { resolveImage?: (src: string) => string | undefined; omitBlobImages?: boolean }
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
function convert(md: string, rich: boolean, options?: ImageOptions): string {
  const tree = fromMarkdown(md, { extensions: [gfmStrikethrough()], mdastExtensions: [gfmStrikethroughFromMarkdown()] })
  const definitions = new Map<string, Definition>()
  function index(node: RootContent) {
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier, node)
    if ('children' in node) node.children.forEach(index)
  }
  tree.children.forEach(index)
  const literal = (s: string) => rich ? escape(s) : s
  const wrap = (tag: string, s: string) => rich ? '<' + tag + '>' + s + '</' + tag + '>' : s
  function render(node: RootContent): string {
    const children = (separator = '') => 'children' in node ? node.children.map(render).filter(Boolean).join(separator) : ''
    switch (node.type) {
      case 'text': case 'html': return literal(node.value)
      case 'heading': return wrap('h' + Math.min(node.depth, 3), children())
      case 'paragraph': return wrap('p', children())
      case 'strong': return wrap('strong', children())
      case 'emphasis': return wrap('em', children())
      case 'delete': return wrap('del', children())
      case 'inlineCode': return wrap('code', literal(node.value))
      case 'code': return wrap('pre', wrap('code', literal(node.value)))
      case 'blockquote': return wrap('blockquote', children('\n\n'))
      case 'thematicBreak': return rich ? '<hr>' : '——'
      case 'break': return rich ? '<br>' : '\n'
      case 'list': {
        const list = node.children.map((item, i) => rich ? render(item) :
          (node.ordered ? ((node.start ?? 1) + i) + '. ' : '• ') + render(item).replaceAll('\n', '\n  ')).join('\n')
        if (rich && node.ordered && node.start != null && node.start !== 1) return '<ol start="' + node.start + '">' + list + '</ol>'
        return wrap(node.ordered ? 'ol' : 'ul', list)
      }
      case 'listItem': return wrap('li', children('\n'))
      case 'image': case 'imageReference': {
        const src = node.type === 'image' ? node.url : definitions.get(node.identifier)?.url
        if (options?.omitBlobImages && node.type === 'image' && quireBlobId(node.url)) return ''
        const url = rich && src ? options?.resolveImage?.(src) : undefined
        if (url && (httpUrl(url) || /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|tiff|x-icon);base64,[a-z0-9+/=\s]+$/i.test(url)))
          return '<img src="' + escape(url) + '" alt="' + escape(node.alt ?? '') + '">'
        return literal(node.alt ?? '')
      }
      case 'link': case 'linkReference': {
        const label = children()
        const url = node.type === 'link' ? node.url : definitions.get(node.identifier)?.url
        if (!url || !httpUrl(url)) return label
        return rich ? '<a href="' + escape(url) + '">' + label + '</a>' : label === url ? label : label + ' (' + url + ')'
      }
      default: return children()
    }
  }
  return tree.children.map(render).filter(Boolean).join('\n\n')
}
export const markdownToPlainText = (md: string) => convert(md, false)
export const markdownToRichHtml = (md: string, options?: ImageOptions) => convert(md, true, options)
export function composeStackText(items: readonly QuireItem[], format: 'plain' | 'markdown' | 'rich', options?: ImageOptions): string {
  return items.filter(i => i.deletedAt === null && (i.type === 'text' || i.type === 'link'))
    .sort((a, b) => a.orderIndex - b.orderIndex || a.id.localeCompare(b.id))
    .map(i => {
      const text = i.type === 'link' ? i.meta.url || i.content : i.content
      if (i.type === 'link' && format === 'rich' && httpUrl(text)) return '<p><a href="' + escape(text) + '">' + escape(text) + '</a></p>'
      if (i.type === 'link' && format === 'plain') return text
      return format === 'markdown' ? text : convert(text, format === 'rich', options)
    }).filter(Boolean).join('\n\n')
}
