import type { ReactNode } from 'react'

/** One applied filter as the table-top bar shows it: key = the wire word's
    query key (removal semantics belong to the page), label/value = the one
    shared vocabulary (lib/exportFilters), so chips, export file names and
    PDF headings can never disagree about what is applied. */
export interface AppliedFilterChip {
  key: string
  label: string
  value: string
  /** The employees the filtered section currently holds — the table read's
      own total under the composed query. Absent while no read has landed,
      and then the chip renders without it. */
  count?: number
  /** Drops exactly this one word from the composed query. */
  onRemove: () => void
}

interface FilterChipsBarProps {
  /** Every non-blank filter word, reading order — nothing when the query
      sits at its defaults, and the bar with it. */
  chips: readonly AppliedFilterChip[]
  /** The bar's own Clear all: the same reset the Search & Filter popover's
      button performs, surfaced at the table so the applicant sees both. */
  onClearAll: () => void
}

/** The applied-filter chips above a table: each word highlighted with its
    own close X, plus one Clear all. Empty query ⟹ no bar. */
export function FilterChipsBar({ chips, onClearAll }: FilterChipsBarProps): ReactNode {
  if (chips.length === 0) return null
  return (
    <div className="filter-chips" role="list" aria-label="Applied filters">
      {chips.map((chip) => (
        <span className="filter-chips__chip" role="listitem" key={chip.key}>
          <span className="filter-chips__chip-label">{chip.label}</span>
          <span className="filter-chips__chip-value">{chip.value}</span>
          {chip.count !== undefined ? (
            <span className="filter-chips__chip-count mono" title={`${chip.count} employee${chip.count === 1 ? '' : 's'} in this filtered view`}>
              {chip.count}
            </span>
          ) : null}
          <button
            type="button"
            className="filter-chips__x"
            aria-label={`Remove ${chip.label} filter`}
            onClick={chip.onRemove}
          >
            ✕
          </button>
        </span>
      ))}
      <button
        type="button"
        className="filter-chips__clear"
        aria-label="Clear all filters"
        onClick={onClearAll}
      >
        Clear all
      </button>
    </div>
  )
}
