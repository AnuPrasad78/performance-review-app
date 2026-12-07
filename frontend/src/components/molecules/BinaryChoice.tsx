import { Button } from '../atoms/Button'
import type { ReactNode } from 'react'

export interface BinaryChoiceProps {
  /** The question asked before the buttons; the caller owns the wording. */
  question: ReactNode
  value: boolean | null
  disabled?: boolean
  error?: string | null
  onChange(value: boolean): void
}

/** A two-option question asked in the wizard's own button voice: the picked
    option reads as the filled teal action, the other as its outlined pair —
    not the chip pair, whose compact scale belongs to the rating strip. Its
    own molecule — not the Toggle — because the answer is an explicit pick
    the submit rules read, not a switch to flip while passing by. */
export function BinaryChoice({
  question,
  value,
  disabled = false,
  error,
  onChange,
}: BinaryChoiceProps) {
  const options: readonly { label: string; value: boolean }[] = [
    { label: 'Yes', value: true },
    { label: 'No', value: false },
  ]
  return (
    <div className="binary-choice">
      <p className="question-panel__prompt">
        {question} <span className="req">*</span>
      </p>
      <div className="seg" role="group">
        {options.map((option) => {
          const isActive = option.value === value
          return (
            <Button
              key={option.label}
              variant={isActive ? 'primary' : 'ghost'}
              className={isActive ? 'btn--sentence' : 'btn--back'}
              disabled={disabled}
              aria-pressed={isActive}
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </Button>
          )
        })}
      </div>
      {error !== null && error !== undefined ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  )
}
