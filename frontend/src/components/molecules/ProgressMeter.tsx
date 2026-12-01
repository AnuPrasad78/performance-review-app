export interface ProgressMeterProps {
  label: string
  /** Completed portion of the whole, shown as a percentage 0–100. */
  percent: number
  valueLabel: string
  /** A column header or card heading may already name it — a meter nested
      there would read the word twice and stays bare. */
  showLabel?: boolean
}

export function ProgressMeter({ label, percent, valueLabel, showLabel = true }: ProgressMeterProps) {
  const clamped = Math.max(0, Math.min(100, percent))
  return (
    <div className="bar-row">
      {showLabel ? <span className="bar-row__label mono">{label}</span> : null}
      <div
        className="bar-row__track"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        aria-label={label}
      >
        <div className="bar-row__fill" style={{ width: `${clamped}%` }} />
      </div>
      <span className="bar-row__value mono">{valueLabel}</span>
    </div>
  )
}
