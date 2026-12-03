import { pickFile } from '../platform/bridge'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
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
  const [manualHeight, setManualHeight] = useState<number | null>(null)
  const inputId = useId()
  const section = useRef<HTMLElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const composing = useRef(false)
  const ended = useRef(-Infinity)
  const sending = useRef(false)
  const drag = useRef<{ y: number; height: number } | null>(null)
  const moved = useRef(false)
  useLayoutEffect(() => {
    const input = box.current
    if (compact || !input) return
    const resize = () => {
      const scroll = input.scrollTop
      if (manualHeight === null) {
        input.style.overflowY = 'hidden'
        input.style.height = '0px'
        input.style.height = input.scrollHeight + 'px'
        input.style.overflowY = ''
      } else {
        input.style.height = manualHeight + 'px'
      }
      input.scrollTop = scroll
    }
    resize()
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [compact, manualHeight, value])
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
    const rootStyle = document.documentElement.style
    const panel = section.current
    const layout = () => {
      if (panel) rootStyle.setProperty('--composer-height', panel.offsetHeight + 'px')
    }
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(layout)
    if (panel) observer?.observe(panel)
    keyboard()
    layout()
    viewport?.addEventListener('resize', keyboard)
    viewport?.addEventListener('scroll', keyboard)
    return () => {
      window.removeEventListener('quire:focus', focus)
      viewport?.removeEventListener('resize', keyboard)
      viewport?.removeEventListener('scroll', keyboard)
      observer?.disconnect()
      rootStyle.removeProperty('--composer-height')
      rootStyle.removeProperty('--keyboard-inset')
    }
  }, [compact])
  async function submit() {
    if (!value.trim() || sending.current) return
    sending.current = true
    setBusy(true)
    try {
      await capture(value)
      setValue((current) => (current === value ? '' : current))
      setManualHeight(null)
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
      ref={section}
      className={'composer ' + (compact ? 'compact' : 'main-composer')}
      aria-label={compact ? '追加内容' : '速记'}
    >
      {!compact && (
        <button
          type="button"
          className="composer-grip"
          aria-label="调整输入框高度"
          aria-controls={inputId}
          title="拖动调节高度，点击展开或恢复自动高度"
          onPointerDown={(e) => {
            if (e.button !== 0 || !box.current) return
            e.preventDefault()
            e.currentTarget.setPointerCapture(e.pointerId)
            drag.current = { y: e.clientY, height: box.current.offsetHeight }
            moved.current = false
          }}
          onPointerMove={(e) => {
            if (!drag.current || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            const delta = drag.current.y - e.clientY
            if (!moved.current && Math.abs(delta) < 4) return
            moved.current = true
            setManualHeight(Math.max(0, drag.current.height + delta))
          }}
          onLostPointerCapture={() => {
            drag.current = null
          }}
          onClick={(e) => {
            if (e.detail > 0 && moved.current) return
            setManualHeight(manualHeight === null ? (box.current?.offsetHeight ?? 0) + 120 : null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Home') {
              e.preventDefault()
              setManualHeight(null)
            } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              const step = e.key === 'ArrowUp' ? 24 : -24
              setManualHeight(Math.max(0, (box.current?.offsetHeight ?? 0) + step))
            }
          }}
        />
      )}
      <div className="composer-body">
        {!compact && <PenLine className="nib" size={18} />}
        <textarea
          ref={box}
          id={inputId}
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
