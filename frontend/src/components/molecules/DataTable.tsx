import type { KeyboardEvent, ReactNode } from 'react'
import { Icon } from '../atoms/Icon'

export interface DataTableSort {
  /** The wire word the read currently sorts by and its direction. */
  sortBy: string
  sortOrder: 'asc' | 'desc'
  /** A sortable header click sends its column's sortKey; the owner decides
      the next room (asc -> desc for the same key, asc for a new one). */
  onChange: (sortKey: string) => void
}

/** Checkbox row selection the table prepends itself — one narrow column
    the callers never hand-roll cells for. The owner holds the key set;
    "select all" covers exactly the rows this table renders right now (the
    filtered page slice), never what the server would have shown. */
export interface DataTableSelection<Row> {
  selectedKeys: ReadonlySet<string>
  toggleRow: (row: Row) => void
  toggleAll: (rows: readonly Row[]) => void
  /** Veto: renders no checkbox at all — a row visible but not claimable
      (the reminder never goes to someone already submitted). */
  isSelectable?: (row: Row) => boolean
  /** Each checkbox carries its own name as its label ("Select Asha Menon"). */
  ariaLabel: (row: Row) => string
  /** The header's select-all label ("Select all listed employees"). */
  allLabel: string
}

export interface DataTableColumn<Row> {
  key: string
  header: string
  cell: (row: Row) => ReactNode
  /** Secondary columns drop out in phone view so the table stays readable. */
  hideOnMobile?: boolean
  /** Long free-form cells (an email address) wrap on a phone instead of
      driving the row's horizontal scroll everywhere else stills nowrap. */
  wrap?: boolean
  /** The wire sort word this header toggles; the column is sortable only
      while the table carries a `sort` prop. */
  sortKey?: string
  /** Pins the column to the table's left edge while the rest scroll
      sideways under it — for the leading identity column only. */
  sticky?: boolean
}

function cellClass<Row>(column: DataTableColumn<Row>): string | undefined {
  const classes = [
    column.hideOnMobile ? 'col-desktop' : '',
    column.sticky ? 'table__cell--sticky' : '',
    column.wrap ? 'table__wrap' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return classes === '' ? undefined : classes
}

export interface DataTableProps<Row> {
  columns: readonly DataTableColumn<Row>[]
  rows: readonly Row[]
  rowKey: (row: Row) => string
  emptyMessage: string
  /** Reveals this table's row content elsewhere; rows stay keyboard-reachable. */
  onRowClick?: (row: Row) => void
  activeRowKey?: string | null
  /** Header sort state; omitted means every header stays plain text. */
  sort?: DataTableSort
  /** One node per column key rendered beside the header text — a column
      filter menu lives here when a table needs one. */
  headerAdornments?: Readonly<Record<string, ReactNode>>
  /** Centers every header and cell — for tables whose columns read as
      uniform entries (the roster), not ledgers that scan on the left. */
  centered?: boolean
  /** Phone affordance for wide tables that keep every column: the scroll hint
      labels the swipe that reveals the rest (off by default — a hint on a
      table that already fits is noise). */
  mobileScrollHint?: boolean
  /** Present = prepend a checkbox selection column (see DataTableSelection).
      Toggling stays in the checkboxes only — a table carrying both this and
      `onRowClick` keeps those two gestures separate by design. */
  selection?: DataTableSelection<Row>
}

export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  emptyMessage,
  onRowClick,
  activeRowKey = null,
  sort,
  headerAdornments,
  mobileScrollHint = false,
  centered = false,
  selection,
}: DataTableProps<Row>) {
  const selectable = onRowClick !== undefined

  const activate = (event: KeyboardEvent<HTMLTableRowElement>, row: Row) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onRowClick?.(row)
    }
  }

  const { selectedKeys, isSelectable } = selection ?? {}
  const selectableRows = isSelectable === undefined ? rows : rows.filter(isSelectable)
  const selectedCount = selectedKeys === undefined ? 0 : selectableRows.filter((row) => selectedKeys.has(rowKey(row))).length
  const allSelected = selectedCount === selectableRows.length
  const someSelected = selectedCount > 0 && !allSelected
  const columnCount = selection === undefined ? columns.length : columns.length + 1

  return (
    <>
      {mobileScrollHint ? (
        <p className="table-scroll-hint" aria-hidden="true">
          SWIPE THE TABLE SIDEWAYS TO SEE EVERY COLUMN
        </p>
      ) : null}
      <div className="table-scroll">
        <table className={centered ? 'table table--center' : 'table'}>
        <thead>
          <tr>
            {selection !== undefined ? (
              <th scope="col" className="table__check-cell">
                <input
                  type="checkbox"
                  className="table__check"
                  disabled={selectableRows.length === 0}
                  checked={allSelected && selectableRows.length > 0}
                  onChange={() => selection.toggleAll(selectableRows)}
                  aria-checked={someSelected ? 'mixed' : allSelected ? 'true' : 'false'}
                  aria-label={selection.allLabel}
                  ref={(node) => {
                    if (node !== null) node.indeterminate = someSelected
                  }}
                />
              </th>
            ) : null}
            {columns.map((column) => {
            const sortable = sort !== undefined && column.sortKey !== undefined
            const active = sortable && sort.sortBy === column.sortKey
            const adornment = headerAdornments?.[column.key]
            return (
              <th
                key={column.key}
                scope="col"
                className={cellClass(column)}
                aria-sort={active ? (sort.sortOrder === 'asc' ? 'ascending' : 'descending') : undefined}
              >
                {sortable ? (
                  <button
                    type="button"
                    className="table__sort"
                    aria-label={`Sort by ${column.header}`}
                    onClick={() => sort.onChange(column.sortKey as string)}
                  >
                    {column.header}
                    {active ? (
                      <Icon name={sort.sortOrder === 'asc' ? 'chevron-up' : 'chevron-down'} size={11} />
                    ) : null}
                  </button>
                ) : (
                  column.header
                )}
                {adornment ?? null}
              </th>
            )
          })}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={columnCount} className="table__empty">
              {emptyMessage}
            </td>
          </tr>
        ) : (
          rows.map((row) => {
            const key = rowKey(row)
            const classes = [
              selectable ? 'table__row--selectable' : '',
              key === activeRowKey ? 'table__row--active' : '',
            ]
              .filter(Boolean)
              .join(' ')
            return (
              <tr
                key={key}
                className={classes === '' ? undefined : classes}
                tabIndex={selectable ? 0 : undefined}
                onClick={selectable ? () => onRowClick?.(row) : undefined}
                onKeyDown={selectable ? (event) => activate(event, row) : undefined}
              >
                {selection !== undefined ? (
                  <td className="table__check-cell">
                    {/* Every row owns its check cell even when the row is
                        not claimable — dropping the cell would shift the
                        whole row one column left of its header. */}
                    {selection.isSelectable === undefined || selection.isSelectable(row) ? (
                      <input
                        type="checkbox"
                        className="table__check"
                        checked={selection.selectedKeys.has(key)}
                        onChange={(event) => {
                          event.stopPropagation()
                          selection.toggleRow(row)
                        }}
                        onClick={(event) => event.stopPropagation()}
                        aria-label={selection.ariaLabel(row)}
                      />
                    ) : null}
                  </td>
                ) : null}
                {columns.map((column) => (
                  <td key={column.key} className={cellClass(column)}>
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            )
          })
        )}
        </tbody>
        </table>
      </div>
    </>
  )
}

