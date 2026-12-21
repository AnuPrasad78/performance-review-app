import { Button } from '../atoms/Button'
import { Select } from '../atoms/Select'

/** The mock's page footer options; the page size list stays small and fixed. */
const PAGE_SIZE_OPTIONS: readonly number[] = [10, 25, 50]

export interface BoardFooterProps {
  /** The rows the composed query matches in full — the server's own count,
      never the page slice's length. */
  total: number
  page: number
  pageSize: number
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  /** The rows-per-page label's noun — the team boards count employees, the
      Manager Overview counts manager rows. */
  label?: string
}

/** The mock's board footer: rows-per-page select, the server range, and the
    prev/page/next pager — shared by the direct-report and covered boards. */
export function BoardFooter({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  label = 'Employees per page',
}: BoardFooterProps) {
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const rangeStart = (page - 1) * pageSize + 1
  const rangeEnd = Math.min(page * pageSize, total)
  return (
    <nav className="reportees-board__footer" aria-label="Board pages">
      <label className="reportees-board__rpp">
        {label}
        <Select
          ariaLabel={label}
          className="reportees-board__rpp-select"
          value={String(pageSize)}
          options={PAGE_SIZE_OPTIONS.map((size) => ({ value: String(size), label: String(size) }))}
          onChange={(value) => onPageSizeChange(Number(value))}
        />
      </label>
      <span className="reportees-board__range">
        {rangeStart}–{rangeEnd} of {total}
      </span>
      <span className="reportees-board__pager">
        <Button variant="ghost" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
          ‹ Prev
        </Button>
        <span className="reportees-board__page-chip" aria-current="page">
          {page}
        </span>
        <Button variant="ghost" size="sm" disabled={page >= pageCount} onClick={() => onPageChange(page + 1)}>
          Next ›
        </Button>
      </span>
    </nav>
  )
}
