import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface PanelModalProps {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
}

const FOCUSABLE =
  'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function PanelModal({ open, title, onClose, children }: PanelModalProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    if (!dialog) return

    const previousFocus = document.activeElement
    const background = [...document.body.children].filter(
      (element): element is HTMLElement => element instanceof HTMLElement && element !== dialog,
    )
    const previousInert = background.map((element) => element.inert)
    background.forEach((element) => { element.inert = true })

    const focusable = () => [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)]
      .filter((element) => element.getClientRects().length > 0)
    const focusFirst = () => (focusable()[0] ?? dialog).focus()
    focusFirst()

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      } else if (event.key === 'Tab') {
        const elements = focusable()
        const first = elements[0]
        const last = elements.at(-1)
        if (!first || !last) {
          event.preventDefault()
          dialog.focus()
        } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }
    }
    const onFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !dialog.contains(event.target)) focusFirst()
    }
    dialog.addEventListener('keydown', onKey)
    document.addEventListener('focusin', onFocus)
    return () => {
      dialog.removeEventListener('keydown', onKey)
      document.removeEventListener('focusin', onFocus)
      background.forEach((element, index) => { element.inert = previousInert[index] })
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus()
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    <div ref={dialogRef} className="panel-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <button type="button" className="panel-modal-backdrop" tabIndex={-1} aria-label="Close panel" onClick={onClose} />
      <div className="panel-modal-sheet">
        <div className="panel-modal-head">
          <h2 id={titleId} className="panel-modal-title">{title}</h2>
          <button type="button" className="panel-modal-close" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="panel-modal-body">{children}</div>
      </div>
    </div>,
    document.body,
  )
}
