import { createContext, useContext, useEffect, useState } from 'react'
import Image from '@tiptap/extension-image'
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from '@tiptap/react'
import { blobImageMarkdown, markdownToPlainText, quireBlobId } from '@quire/shared'
import { copyImage } from '../platform/bridge'
import type { SyncClient } from '../sync/syncClient'

interface ImageActions {
  client: SyncClient
  preview: (id: string, alt: string) => void
  report: (message: string) => void
}
export const ImageContext = createContext<ImageActions | null>(null)

export function useBlobImage(id: string | undefined, client?: SyncClient) {
  const [src, setSrc] = useState({ url: '', error: '' })
  useEffect(() => {
    if (!id || !client) return
    let active = true, url = ''
    setSrc({ url: '', error: '' })
    client.blobById(id).then(blob => {
      if (active) {
        url = URL.createObjectURL(blob)
        setSrc({ url, error: '' })
      }
    }).catch(error => { if (active) setSrc({ url: '', error: String(error) }) })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, client])
  return src
}

function QuireImageView({ node, deleteNode }: NodeViewProps) {
  const actions = useContext(ImageContext)
  const id = quireBlobId(node.attrs.src || '')
  const alt = node.attrs.alt || '图片'
  const { url, error } = useBlobImage(id, actions?.client)
  return <NodeViewWrapper as="span" className="inline-image" contentEditable={false}>
    {id && actions ? <>
      <button type="button" className="inline-preview" aria-label={'预览 ' + alt}
        onClick={() => actions.preview(id, alt)}>
        {url ? <img src={url} alt={alt} draggable={false} /> : error ? alt + ' · 无法读取图片' : '正在读取图片…'}
      </button>
      <span className="image-tools" onMouseDown={e => e.preventDefault()}>
        <button onClick={() => void copyImage(actions.client.blobById(id)).then(
          () => actions.report('已复制原图'), error => actions.report(String(error)))}>复制原图</button>
        <button onClick={deleteNode}>删除</button>
      </span>
    </> : alt}
  </NodeViewWrapper>
}

export const QuireImage = Image.extend({
  draggable: false,
  parseMarkdown(token, helpers) {
    if (token.raw && quireBlobId(token.href)) return helpers.createNode('image', {
      src: token.href, title: token.title, alt: markdownToPlainText(token.raw),
    })
    return this.parent!(token, helpers)
  },
  renderMarkdown(node, helpers, context) {
    const attrs = node.attrs
    const id = quireBlobId(attrs?.src || '')
    if (id) return blobImageMarkdown(id, attrs?.alt ?? '', attrs?.title)
    return this.parent!(node, helpers, context)
  },
  addNodeView() {
    return ReactNodeViewRenderer(QuireImageView, { as: 'span' })
  },
}).configure({ inline: true })
