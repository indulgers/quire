import { pickFile } from '../platform/bridge'
import { useEffect, useRef, useState } from 'react'
import { detectContentType } from '@quire/shared'
import { ArrowUp, Paperclip, PenLine } from 'lucide-react'

export function Composer({
  capture,
  compact = false,
  report,
}: {
  capture: (v: string | File) => Promise<unknown>
  compact?: boolean
  report: (s: string) => void
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const ended = useRef(-Infinity)
  const sending = useRef(false)
  useEffect(() => {
    if (compact) return
    const focus = () => box.current?.focus()
    window.addEventListener('quire:focus', focus)
    const viewport = window.visualViewport
    const keyboard = () => {
      const gap =
        viewport && viewport.scale === 1
          ? Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
          : 0
      document.documentElement.style.setProperty('--keyboard-inset', gap + 'px')
    }
    keyboard()
    viewport?.addEventListener('resize', keyboard)
    viewport?.addEventListener('scroll', keyboard)
    return () => {
      window.removeEventListener('quire:focus', focus)
      viewport?.removeEventListener('resize', keyboard)
      viewport?.removeEventListener('scroll', keyboard)
      document.documentElement.style.removeProperty('--keyboard-inset')
    }
  }, [compact])
  async function submit() {
    if (!value.trim() || sending.current) return
    sending.current = true
    setBusy(true)
    try {
      await capture(value)
      setValue((current) => (current === value ? '' : current))
    } catch (e) {
      report(String(e instanceof Error ? e.message : e))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  async function files(input: File[]) {
    try {
      for (const f of input) await capture(f)
    } catch (e) {
      report(e instanceof Error ? e.message : '附件保存失败')
    }
  }
  return (
    <section
      className={'composer ' + (compact ? 'compact' : 'main-composer')}
      aria-label={compact ? '追加内容' : '速记'}
    >
      <div className="composer-body">
        {!compact && <PenLine className="nib" size={18} />}
        <textarea
          ref={box}
          rows={compact ? 1 : 2}
          aria-label={compact ? '追加到主题卡' : '新建卡片'}
          placeholder={compact ? '追加到这张主题卡…' : '写下想法，或粘贴内容…'}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
            ended.current = performance.now()
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey) {
              ended.current = -Infinity
              return
            }
            if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            e.preventDefault()
            const confirming = performance.now() - ended.current <= 30
            ended.current = -Infinity
            if (!confirming) void submit()
          }}
          onPaste={(e) => {
            const pasted = Array.from(e.clipboardData.items)
              .filter((i) => i.kind === 'file')
              .map((i) => i.getAsFile())
              .filter((f): f is File => !!f)
            if (pasted.length) {
              e.preventDefault()
              void files(pasted)
              return
            }
            const html = e.clipboardData.getData('text/html')
            const plain = e.clipboardData.getData('text/plain')
            const pastedText = /^\s*(?:<!doctype html|<html\b)/i.test(html) ? html : plain || html
            if (!value.trim() && ['h5', 'link'].includes(detectContentType(pastedText))) {
              e.preventDefault()
              void capture(pastedText).catch((err) => {
                setValue(pastedText)
                report(err.message)
              })
            } else if (!plain && html) {
              e.preventDefault()
              setValue(html)
            }
          }}
        />
      </div>
      <div className="composer-tools">
        <button className="attach" aria-label="添加附件" onClick={() => void pickFile(file.current).catch(e => report(String(e)))}>
          <Paperclip size={16} />
          <span>附件</span>
        </button>
        <input
          ref={file}
          type="file"
          hidden
          multiple
          onChange={(e) => {
            void files(Array.from(e.target.files ?? []))
            e.target.value = ''
          }}
        />
        <small>Shift + Enter 换行</small>
        <button
          aria-label="保存卡片"
          className="submit"
          disabled={busy || !value.trim()}
          onClick={() => void submit()}
        >
          <ArrowUp size={17} />
        </button>
      </div>
    </section>
  )
}
