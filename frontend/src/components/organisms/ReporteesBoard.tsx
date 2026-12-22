import { useState } from 'react'
import { Button } from '../atoms/Button'
import { Icon } from '../atoms/Icon'
import { Card } from '../atoms/Card'
import { BoardFooter } from '../molecules/BoardFooter'
import { EmployeeReviewCard } from '../molecules/EmployeeReviewCard'
import { ExportMenuButton } from '../molecules/ExportMenuButton'
import { EmployeeDetailCard } from './EmployeeDetailCard'
import { isPastSubmission } from '../../lib/reviewStatusStore'
import searchIcon from '../../assets/search.svg'
import type { ManagerBoardFacetKey, ManagerBoardFacets } from '../../lib/managerBoardFilters'
import type { ExportFormat } from '../../lib/tableExport'
import type { DelegationWire, ManagerReminderResult, ReviewStatusWire } from '../../lib/types'

/** The bulk-download selection mode's state and verbs, owned by the page —
    the board renders them: per-row checkboxes, the select-all row, the two
    download verbs (forms ZIP, employee-data report) and the exit. */
export interface ReporteesSelection {
  /** How many rows the picks amount to — in the all-matched mode every
      matched row minus the ones ticked off, elsewhere the explicit set. */
  selectedCount: number
  /** A row's tick: in the all-matched mode every row is, minus the rows
      ticked off; elsewhere the explicit set decides. */
  isSelected: (employeeId: string) => boolean
  /** The composed query's whole matched count — Select All's "(n)". */
  total: number
  /** Any export in flight — both download buttons go inert while it runs. */
  busy: boolean
  /** Only the forms ZIP's download — Download Forms spins for it alone. */
  formsBusy: boolean
  notice: string | null
  onToggle: (employeeId: string) => void
  onToggleAll: () => void
  onDownloadForms: () => void
  /** Settles when the file is saved, so the export menu spins for the whole
      download rather than until the promise hands the work off. Absent
      where the board has no data export to offer. */
  onDownloadData?: (format: ExportFormat) => Promise<void>
  onExit: () => void
}

export interface ReporteesBoardProps {
  /** The rows the server sliced for this page — every narrowing (the
      header's tiles, search, facets) and the paging ride the board read. */
  reportees: readonly ReviewStatusWire[]
  /** The rows the composed query matches in full — the footer's range and
      page count read the server's own count, never the slice's length. */
  total: number
  /** The page slice's shape; the page owns its state, the board renders it. */
  page: number
  pageSize: number
  /** In-flight board read: the rows dim while the next page travels. */
  busy?: boolean
  /** The manager window's locked verdict: the rows read, the review actions
      mute under the unlock note. */
  locked?: boolean
  unlockNote?: string | null
  onPageChange: (page: number) => void
  onPageSizeChange: (pageSize: number) => void
  /** This manager's active coverage grant, pairing the "covered by" meta on
      the card rows. */
  coverage: DelegationWire | null
  /** The team search, wired by the page (the value is its state, the read
      debounced there); the input sits in the filter row's right group. */
  search: string
  onSearchChange: (search: string) => void
  /** The roster facet picks riding the board read, their option lists read
      off the whole team, and the page's per-facet setter — the filter row's
      selects. */
  facets: ManagerBoardFacets
  facetOptions: Record<ManagerBoardFacetKey, readonly string[]>
  onFacetChange: (facet: ManagerBoardFacetKey, value: string) => void
  onClearFacets: () => void
  /** Reportees whose forms have not been submitted yet cannot be opened —
      the server refuses them anyway; the card offers the reminder instead. */
  onOpen: (employeeId: string) => void
  onSchedule: (employeeId: string) => void
  /** The reminder send, owned by the page (it owns the API client); the
      card renders only the outcome. */
  onSendReminder: (employeeId: string) => Promise<ManagerReminderResult>
  /** The download entry point: the caption row's icon button that turns
      selection on. Omitted while selecting (the toolbar owns the way out). */
  onEnterSelect?: () => void
  /** Present only while the selection mode is on — the board then renders
      checkboxes on every row and the toolbar above the list. */
  selection?: ReporteesSelection
}

/** The "covered by Divya Menon from 22/12" tail of a card's meta line —
    day/month on the delegation's start date. */
function coverageNoteFor(coverage: DelegationWire | null, employeeId: string): string | null {
  if (coverage === null || coverage.startsOn === null) return null
  if (!coverage.teamWide && !coverage.coveringEmployees.some((covered) => covered.employeeId === employeeId)) {
    return null
  }
  const start = coverage.startsOn
  return `covered by ${coverage.delegate.name} from ${start.slice(8, 10)}/${start.slice(5, 7)}`
}

export function ReporteesBoard({
  reportees,
  total,
  page,
  pageSize,
  busy = false,
  locked = false,
  unlockNote = null,
  onPageChange,
  onPageSizeChange,
  coverage,
  search,
  onSearchChange,
  facets,
  facetOptions,
  onFacetChange,
  onClearFacets,
  onOpen,
  onSchedule,
  onSendReminder,
  onEnterSelect,
  selection,
}: ReporteesBoardProps) {
  // The Details modal: one open row at a time; the card is the roster record
  // read view, with the row's own form status mapped from the lifecycle word.
  const [selected, setSelected] = useState<ReviewStatusWire | null>(null)
  const selecting = selection !== undefined
  const needsSelection = selection !== undefined && selection.selectedCount === 0
  const everythingSelected =
    selection !== undefined && selection.total > 0 && selection.selectedCount === selection.total
  // the Reset link and the results count speak for the facets and the search
  // — a clean facet set with an empty search shows neither
  const facetSet = Object.values(facets).some((value) => value !== '')
  const narrowed = facetSet || search !== ''
  return (
    <Card>
      <div className="reportees-board__filters">
        <div className="reportees-board__facets">
          <FacetSelect
            label="Account"
            value={facets.account}
            options={facetOptions.account}
            onChange={(value) => onFacetChange('account', value)}
          />
          <FacetSelect
            label="Project"
            value={facets.project}
            options={facetOptions.project}
            onChange={(value) => onFacetChange('project', value)}
          />
          <FacetSelect
            label="Business Unit"
            value={facets.businessUnit}
            options={facetOptions.businessUnit}
            onChange={(value) => onFacetChange('businessUnit', value)}
          />
          <FacetSelect
            label="Location"
            value={facets.location}
            options={facetOptions.location}
            onChange={(value) => onFacetChange('location', value)}
          />
          {facetSet ? (
            <button type="button" className="reportees-board__reset" onClick={onClearFacets}>
              Reset
            </button>
          ) : null}
        </div>
        <div className="reportees-board__filters-side">
          <div className="reportees-board__search-box">
            <img aria-hidden="true" src={searchIcon} width={24} height={24} alt="" />
            <input
              className="reportees-board__search"
              type="search"
              value={search}
              placeholder="Search by name or designation"
              aria-label="Search team"
              onChange={(event) => onSearchChange(event.target.value)}
            />
          </div>
          {!selecting && onEnterSelect !== undefined ? (
            <button
              type="button"
              className="icon-btn reportees-board__download"
              aria-label="Download"
              title={locked ? (unlockNote ?? 'Select employees to download') : 'Select employees to download'}
              disabled={locked}
              onClick={onEnterSelect}
            >
              <Icon name="download" size={18} weight={2.5} />
            </button>
          ) : null}
        </div>
      </div>
      {narrowed ? (
        <p className="reportees-board__count">
          {total} result{total === 1 ? '' : 's'} found
        </p>
      ) : null}
      {selection !== undefined ? (
        <>
          <div className="reportees-board__selection">
            <label className="reportees-board__select-all">
              <input
                type="checkbox"
                aria-label="Select all"
                checked={everythingSelected}
                onChange={selection.onToggleAll}
              />
              Select All ({selection.total})
            </label>
            <Button
              size="sm"
              variant="ghost"
              busy={selection.formsBusy}
              disabled={selection.busy || selection.selectedCount === 0}
              data-tip={needsSelection ? 'Please select at least one employee' : undefined}
              onClick={selection.onDownloadForms}
            >
              Download Forms
            </Button>
            {selection.onDownloadData !== undefined ? (
              <ExportMenuButton
                label="Download Employee Data"
                note="The ticked employees' data, downloaded as PDF, Excel or CSV."
                disabled={selection.busy || selection.selectedCount === 0}
                dataTip={needsSelection ? 'Please select at least one employee' : undefined}
                onExport={selection.onDownloadData}
              />
            ) : null}
            <span className="reportees-board__selection-spacer" />
            <Button size="sm" variant="ghost" onClick={selection.onExit}>
              <Icon name="close" size={12} /> Exit Selection
            </Button>
          </div>
          <div className="reportees-board__picked">
            <span className="reportees-board__selected-count">
              {selection.selectedCount} Selected
            </span>
            {selection.notice !== null ? (
              <p className="reportees-board__export-notice" role="status">
                <Icon name="info" size={14} />
                {selection.notice}
              </p>
            ) : null}
          </div>
        </>
      ) : null}
      <div className={busy ? 'reportees-board__list reportees-board__list--busy' : 'reportees-board__list'} aria-busy={busy || undefined}>
        {reportees.length === 0 ? (
          <div className="table__empty">No one matches. Try another filter.</div>
        ) : reportees.map((reportee) => (
          <EmployeeReviewCard
            key={reportee.employee.employeeId}
            reportee={reportee}
            coverageNote={coverageNoteFor(coverage, reportee.employee.employeeId)}
            locked={locked}
            unlockNote={unlockNote}
            onOpen={onOpen}
            onDetails={() => setSelected(reportee)}
            onSchedule={onSchedule}
            onSendReminder={onSendReminder}
            selectable={selecting}
            selected={selecting && selection.isSelected(reportee.employee.employeeId)}
            onToggleSelect={
              selecting ? () => selection.onToggle(reportee.employee.employeeId) : undefined
            }
          />
        ))}
      </div>
      <BoardFooter
        total={total}
        page={page}
        pageSize={pageSize}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />
      {selected !== null ? (
        <EmployeeDetailCard
          employee={selected.employee}
          onClose={() => setSelected(null)}
          formStatus={isPastSubmission(selected.status) ? 'completed' : 'pending'}
        />
      ) : null}
    </Card>
  )
}

function FacetSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: string
  options: readonly string[]
  onChange: (value: string) => void
}) {
  return (
    <label className="reportees-board__facet">
      <select
        value={value}
        aria-label={`Filter by ${label.toLowerCase()}`}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">{label}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M6 9l6 6 6-6" />
      </svg>
    </label>
  )
}
