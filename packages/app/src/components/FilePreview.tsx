import { useEffect, useState } from 'react'
import { ArrowDownToLine, Copy, ExternalLink, Monitor, Smartphone } from 'lucide-react'
import DOMPurify from 'dompurify'
import type { QuireItem } from '@quire/shared'
import { copyImage, download, mobileNative, native, openFileWithSystem } from '../platform/bridge'
import { structured, type ParsedPreview } from '../preview/parse'
import { fileMime } from '../platform/fileMime'
import type { SyncClient } from '../sync/syncClient'
import type { Actions } from './Cards'
import { original, filename } from './cardFile'
import { ShareButton } from './ShareButton'
import { Modal } from './Modal'

const textExtensions = new Set(
  'txt md markdown json yaml yml xml log ini toml env sh bash zsh js mjs cjs ts tsx jsx py rs go java kt swift c h cpp hpp css scss sql dockerfile html htm'.split(
    ' ',
  ),
)
function size(n: number) {
  return n < 1024 ? n + ' B' : n < 1024 ** 2 ? (n / 1024).toFixed(1) + ' KiB' : (n / 1024 ** 2).toFixed(1) + ' MiB'
}
function format(ext: string, mime: string) {
  if (ext === 'svg') return 'image'
  if (structured.has(ext)) return 'structured'
  if (ext === 'pdf' || mime === 'application/pdf') return 'pdf'
  const type = mime.split('/')[0]
  if (['image', 'video', 'audio'].includes(type)) return type
  if (textExtensions.has(ext) || type === 'text') return 'text'
  return 'file'
}

function documentPage(html: string) {
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS:
      'p br h1 h2 h3 h4 h5 h6 strong b em i u s sub sup ul ol li table thead tbody tr td th blockquote img pre code'.split(
        ' ',
      ),
    ALLOWED_ATTR: ['colspan', 'rowspan', 'alt', 'src'],
  })
  const css = getComputedStyle(document.documentElement)
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><style>' +
    'body{max-width:48rem;margin:auto;padding:1.5rem;line-height:1.65;overflow-wrap:anywhere;background:' +
    css.getPropertyValue('--paper') +
    ';color:' +
    css.getPropertyValue('--ink') +
    '}img{max-width:100%;height:auto}table{border-collapse:collapse}td,th{padding:.3em;border:1px solid #888}</style>' +
    clean
  )
}

function Result({ value, sheet, select }: { value: ParsedPreview; sheet: number; select: (sheet: number) => void }) {
  if (value.kind === 'document')
    return <iframe title="Word 文档预览" sandbox="" referrerPolicy="no-referrer" srcDoc={documentPage(value.html)} />
  if (value.kind === 'text')
    return (
      <div className="file-reading">
        <pre>{value.text || '没有可预览的正文。'}</pre>
        {value.limited && <small>仅显示前 1 MiB。</small>}
      </div>
    )
  if (value.kind === 'slides')
    return (
      <section className="file-reading">
        {value.slides.map((slide, i) => (
          <article className="slide-page" key={i}>
            <small>第 {i + 1} 页</small>
            <p>{slide || '此页没有文字。'}</p>
          </article>
        ))}
        {value.limited && <small>仅显示前 200 页。</small>}
      </section>
    )
  if (value.kind === 'archive')
    return (
      <section className="file-reading">
        <p>
          {value.count} 个文件{value.limited && ' · 仅显示前 1000 个条目'}
        </p>
        <ul className="archive-list">
          {value.entries.map((entry, i) => (
            <li key={i}>
              <span>{entry.name}</span>
              <small>{entry.name.endsWith('/') ? '文件夹' : size(entry.size)}</small>
            </li>
          ))}
        </ul>
      </section>
    )
  return (
    <section className="file-reading sheet-reading">
      <nav aria-label="工作表" className="sheet-tabs">
        {value.names.map((name, i) => (
          <button key={i} aria-pressed={i === sheet} onClick={() => select(i)}>
            {name}
          </button>
        ))}
      </nav>
      {value.limited && <small>预览最多 500 行、50 列。较大的文本文件仅读取前 4 MiB。</small>}
      <div className="sheet-scroll">
        {value.rows.length ? (
          <table>
            <tbody>
              {value.rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>空白工作表</p>
        )}
      </div>
    </section>
  )
}

export default function FilePreview({
  item,
  client,
  act,
  report,
  close,
}: {
  item: QuireItem
  client: SyncClient
  act: Actions['act']
  report: Actions['report']
  close: () => void
}) {
  const name = filename(item)
  const ext = (name.split('.').pop() || '').toLowerCase()
  const [blob, setBlob] = useState<Blob>()
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')
  const [mobile, setMobile] = useState(false)
  const [sheet, select] = useState(0)
  const [parsed, setParsed] = useState<ParsedPreview>()
  const mime = fileMime(name, item.meta.mimeType, blob?.type).split(';')[0].toLowerCase()
  const kind = item.type === 'h5' ? 'h5' : format(ext, mime)
  const fallback = kind === 'file' || !!error
  useEffect(() => {
    let active = true
    Promise.resolve(original(item, client))
      .then((b) => {
        if (active) setBlob(b)
      })
      .catch((e) => {
        if (active) setError(String(e))
      })
    return () => {
      active = false
    }
  }, [item, client])
  useEffect(() => {
    if (!blob || !['pdf', 'image', 'video', 'audio'].includes(kind)) return
    const url = URL.createObjectURL(
      blob.slice(0, blob.size, kind === 'pdf' ? 'application/pdf' : ext === 'svg' ? 'image/svg+xml' : mime),
    )
    setUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [blob, kind, ext, mime])
  useEffect(() => {
    if (!blob) return
    if (kind === 'text') {
      let active = true
      blob
        .slice(0, 1024 ** 2)
        .text()
        .then((text) => {
          if (active) setParsed({ kind: 'text', text, limited: blob.size > 1024 ** 2 })
        })
        .catch((e) => {
          if (active) setError(String(e))
        })
      return () => {
        active = false
      }
    }
    if (kind !== 'structured') return
    let worker: Worker
    try {
      worker = new Worker(new URL('../preview/preview.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      setError('此设备无法加载文档预览')
      return
    }
    setParsed(undefined)
    const timeout = setTimeout(() => {
      worker.terminate()
      setError('解析时间过长')
    }, 15000)
    worker.onmessage = ({ data }) => {
      clearTimeout(timeout)
      if (data.error) setError('无法预览此文件 · ' + data.error)
      else setParsed(data.result)
      worker.terminate()
    }
    worker.onerror = () => {
      clearTimeout(timeout)
      worker.terminate()
      setError('无法加载文档预览')
    }
    worker.postMessage({ blob, ext, sheet })
    return () => {
      worker.terminate()
      clearTimeout(timeout)
    }
  }, [blob, ext, kind, sheet])

  const controls = (
    <>
      <button
        disabled={!blob}
        onClick={() =>
          act(async () => {
            await openFileWithSystem(blob!, name, mime)
            if (
              !native() &&
              !(
                typeof navigator.share === 'function' &&
                navigator.canShare?.({ files: [new File([blob!], name, { type: mime })] })
              )
            )
              report('原件已下载，可在系统应用中打开')
          })
        }
      >
        <ExternalLink />
        用系统应用打开
      </button>
      {kind === 'image' && blob && <button onClick={() => act(() => copyImage(Promise.resolve(blob), mime), '已复制原图')}>
        <Copy />复制原图
      </button>}
      <ShareButton
        act={act}
        report={report}
        disabled={!blob}
        label={fallback ? '分享到其他应用' : '分享'}
        payload={() => ({ blob, filename: name, mimeType: mime, title: item.title })}
      />
      <button disabled={!blob} onClick={() => act(() => download(blob!, name), mobileNative() ? undefined : '已导出')}>
        <ArrowDownToLine />
        {fallback ? '导出原件' : '导出'}
      </button>
    </>
  )
  return (
    <Modal wide title={item.title} close={close}>
      {!fallback && (
        <div className="preview-tools">
          {kind === 'h5' && (
            <>
              <button aria-pressed={!mobile} onClick={() => setMobile(false)}>
                <Monitor />
                桌面
              </button>
              <button aria-pressed={mobile} onClick={() => setMobile(true)}>
                <Smartphone />
                手机
              </button>
            </>
          )}
          {controls}
        </div>
      )}
      {ext === 'doc' && !fallback && (
        <small className="preview-note">旧版 .doc 文本预览 · 完整版式可用系统应用打开或分享</small>
      )}
      <div className={'preview-content' + (mobile ? ' mobile' : '')}>
        {fallback ? (
          <section className="file-details">
            <small>{name.includes('.') ? ext.toUpperCase() : '文件'}</small>
            <h3>{name}</h3>
            <p>
              {mime} · {size(blob?.size ?? item.meta.sizeBytes ?? 0)}
            </p>
            {error && <p role="status">{error}</p>}
            <div className="preview-tools">{controls}</div>
          </section>
        ) : kind === 'h5' ? (
          <iframe
            title="交互预览"
            sandbox="allow-scripts allow-forms allow-modals"
            referrerPolicy="no-referrer"
            srcDoc={item.content}
          />
        ) : parsed ? (
          <Result value={parsed} sheet={sheet} select={select} />
        ) : !url ? (
          <p role="status">正在读取原件…</p>
        ) : kind === 'pdf' ? (
          <iframe title="PDF 预览" src={url} />
        ) : kind === 'image' ? (
          <img src={url} alt={name} />
        ) : kind === 'audio' ? (
          <audio aria-label={name} controls src={url} />
        ) : (
          <video aria-label={name} controls playsInline src={url} />
        )}
      </div>
    </Modal>
  )
}
