import type { MouseEvent } from 'react'

export interface ToggleProps {
  /** Off renders the red track with the knob left; on, the green track with
      the knob right. */
  value: boolean
  ariaLabel: string
  disabled?: boolean
  onChange: (event: MouseEvent<HTMLButtonElement>) => void
}

export function Toggle({ value, ariaLabel, disabled = false, onChange }: ToggleProps) {
  return (
    <button
      type="button"
      className={value ? 'toggle toggle--on' : 'toggle toggle--off'}
      aria-pressed={value}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={onChange}
    />
  )
}
