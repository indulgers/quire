import { fromMarkdown } from 'mdast-util-from-markdown'
import type { Image, RootContent } from 'mdast'

export const blobScheme = 'quire-blob://'
export function quireBlobId(src: string): string | undefined {
  return /^quire-blob:\/\/([\w-]+)$/.exec(src)?.[1]
}

export function blobImageMarkdown(id: string, alt: string, title?: string | null) {
  const label = alt.replace(/[\r\n]+/g, ' ').replace(/[\\[\]*_\x60<&]/g, '\\$&')
  const suffix = title ? ' "' + title.replace(/["\\]/g, '\\$&') + '"' : ''
  return '![' + label + '](' + blobScheme + id + suffix + ')'
}

function embeddedImages(md: string) {
  const images: { node: Image; id: string; destination: [number, number] }[] = []
  if (md.includes(blobScheme)) {
    // mdast gives the whole image a position. Keep the destination's own range
    // so replacing an id leaves the original alt, title and escaping untouched.
    const destinations = new WeakMap<Image, [number, number]>()
    const tree = fromMarkdown(md, { mdastExtensions: [{ exit: {
      resourceDestination(token) {
        const node = this.stack[this.stack.length - 1]
        if (node.type === 'image') {
          const bracket = md[token.start.offset] === '<' ? 1 : 0
          destinations.set(node, [token.start.offset + bracket, token.end.offset - bracket])
        }
      },
    } }] })
    function visit(node: RootContent) {
      if (node.type === 'image') {
        const id = quireBlobId(node.url)
        if (id) images.push({ node, id, destination: destinations.get(node)! })
      } else if ('children' in node) node.children.forEach(visit)
    }
    tree.children.forEach(visit)
  }
  return images
}

export function extractQuireBlobIds(md: string): string[] {
  return [...new Set(embeddedImages(md).map(image => image.id))]
}

function transformImages(md: string, range: 'image' | 'destination', replace: (node: Image, id: string) => string | undefined) {
  let text = '', end = 0
  for (const { node, id, destination } of embeddedImages(md)) {
    const replacement = replace(node, id)
    if (replacement === undefined) continue
    const [start, stop] = range === 'destination' ? destination : [node.position!.start.offset!, node.position!.end.offset!]
    text += md.slice(end, start) + replacement
    end = stop
  }
  return text + md.slice(end)
}

export function replaceQuireBlobIds(md: string, map: ReadonlyMap<string, string>): string {
  return map.size ? transformImages(md, 'destination', (_node, id) => {
    const remote = map.get(id)
    if (remote) return blobScheme + remote
  }) : md
}

export function titleFrom(text: string) {
  let alt: string | undefined
  const readable = transformImages(text, 'image', node => {
    alt = alt || node.alt || ''
    return ''
  })
  return (readable.trim().split('\n')[0].replace(/^#{1,6}\s+/, '').trim() ||
    alt || (alt === undefined ? '未命名' : '图文手记')).slice(0, 100)
}
