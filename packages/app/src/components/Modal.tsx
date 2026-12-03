import dialogPolyfill from 'dialog-polyfill'
import { holdPanel } from '../platform/bridge'
import { useEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    const previous = document.activeElement as HTMLElement | null
    const release = holdPanel()
    if (!el.showModal) dialogPolyfill.registerDialog(el)
    el.showModal()
    return () => {
      el.close()
      release()
      previous?.focus()
    }
  }, [])
  return (
    <dialog
      aria-label={title}
      className={'modal' + (wide ? ' wide' : '')}
      ref={ref}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const rect = e.currentTarget.getBoundingClientRect()
          if (e.clientX < rect.left || e.clientY < rect.top || e.clientX > rect.right || e.clientY > rect.bottom)
            close()
        }
      }}
    >
      <header className="modal-head">
        <h2>{title}</h2>
        <button className="icon-btn" onClick={close} aria-label="关闭">
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  )
}
