import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Ellipsis } from 'lucide-react'

export function Menu({ children, label = '更多操作', icon = <Ellipsis size={18} />, className = '' }: {
  children: ReactNode
  label?: string
  icon?: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const menu = ref.current!
    const outside = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) menu.open = false
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      menu.open = false
      menu.querySelector('summary')?.focus()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', escape, true)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', escape, true)
    }
  }, [open])
  return (
    <details className={`menu ${className}`} ref={ref} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary aria-label={label}>{icon}</summary>
      <div className="menu-options" onClick={() => { ref.current!.open = false }}>
        {open && children}
      </div>
    </details>
  )
}
