import type { ReactNode } from 'react'

interface MapNavControlsProps {
  showSpin?: boolean
  autoSpin?: boolean
  onZoomIn: () => void
  onZoomOut: () => void
  onReset: () => void
  onToggleSpin?: () => void
}

export function MapNavControls({
  showSpin = false,
  autoSpin = false,
  onZoomIn,
  onZoomOut,
  onReset,
  onToggleSpin,
}: MapNavControlsProps) {
  return (
    <div className="globe-controls absolute bottom-3 left-3 z-20 flex flex-col gap-1.5">
      <ControlButton label="Zoom in" onClick={onZoomIn}>
        +
      </ControlButton>
      <ControlButton label="Zoom out" onClick={onZoomOut}>
        −
      </ControlButton>
      <ControlButton label="Reset view" onClick={onReset}>
        ⌖
      </ControlButton>
      {showSpin && onToggleSpin && (
        <ControlButton
          label={autoSpin ? 'Pause auto-spin' : 'Enable auto-spin'}
          onClick={onToggleSpin}
          active={autoSpin}
        >
          {autoSpin ? '⟳' : '⏸'}
        </ControlButton>
      )}
    </div>
  )
}

function ControlButton({
  label,
  onClick,
  children,
  active = false,
}: {
  label: string
  onClick: () => void
  children: ReactNode
  active?: boolean
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={[
        'flex h-9 w-9 items-center justify-center rounded-md border border-slate-200/80',
        'bg-white/80 text-sm text-slate-600 shadow-sm backdrop-blur',
        'transition hover:bg-white hover:text-slate-900',
        active ? 'ring-1 ring-slate-300' : '',
      ].join(' ')}
    >
      <span aria-hidden>{children}</span>
    </button>
  )
}
