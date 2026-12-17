export interface ToastProps {
  tone: 'success' | 'error'
  message: string
  /** The toast stays on screen until the manager of the card clicks this —
      no auto-dismiss. */
  onClose: () => void
}

export function Toast({ tone, message, onClose }: ToastProps) {
  const classes = tone === 'error' ? 'toast toast--red' : 'toast'
  return (
    <div role="status" aria-live="polite" className={classes}>
      <span className="toast__dot" aria-hidden="true" />
      <span>{message}</span>
      <button
        type="button"
        className="toast__close"
        aria-label="Dismiss notification"
        onClick={onClose}
      >
        ×
      </button>
    </div>
  )
}
