import { useState } from 'react'
import { CsvImportCard } from '../components/organisms/CsvImportCard'
import { ImportConflictDialog } from '../components/organisms/ImportConflictDialog'
import { ImportErrorDialog } from '../components/organisms/ImportErrorDialog'
import { AdminTemplate } from '../components/templates/AdminTemplate'
import { applyRosterImport, importRosterCsv } from '../lib/api'
import type { Employee, RosterImportReport, RosterRowError } from '../lib/types'
import { useEmployees } from '../hooks/useEmployees'
import { useDelaySkeleton } from '../hooks/useDelaySkeleton'
import { Skeleton } from '../components/atoms/Skeleton'
import { useAdminStore } from '../state/AdminContext'

type FailureState = { detail: string; rowErrors: RosterRowError[] } | null

export function UploadPage() {
  const { notify } = useAdminStore()
  const roster = useEmployees({ page: 1 })
  /** The count band waits 180ms before showing — fast answers never flash. */
  const rosterCountVisible = useDelaySkeleton(!roster.loaded && roster.loading)
  const [analyzing, setAnalyzing] = useState(false)
  const [applying, setApplying] = useState(false)
  const [failure, setFailure] = useState<FailureState>(null)
  const [pendingConflicts, setPendingConflicts] = useState<RosterImportReport | null>(null)
  const [pendingInserts, setPendingInserts] = useState<Employee[]>([])
  const [pendingUnchanged, setPendingUnchanged] = useState(0)

  async function analyzeFile(file: File): Promise<void> {
    setAnalyzing(true)
    setFailure(null)
    setPendingConflicts(null)
    setPendingUnchanged(0)
    const result = await importRosterCsv(file)
    setAnalyzing(false)
    if (!result.ok) {
      setFailure({ detail: result.detail, rowErrors: result.rowErrors })
      return
    }
    const conflictEmails = new Set(result.report.conflicts.map((conflict) => conflict.email))
    const inserts = result.report.employees.filter(
      (employee) => !conflictEmails.has(employee.email),
    )
    // Identical rows (email matched, no field changes) are no-ops: held out
    // of the decision entirely and out of the writes — the admin is told
    // how many matched on the toast instead of a Keep/Update row each.
    const changedConflicts = result.report.conflicts.filter(
      (conflict) => conflict.changedFields.length > 0,
    )
    const unchanged = result.report.conflicts.length - changedConflicts.length
    setPendingUnchanged(unchanged)
    if (changedConflicts.length > 0) {
      setPendingConflicts({ ...result.report, conflicts: changedConflicts })
      setPendingInserts(inserts)
      return
    }
    // No decision needed: only the genuinely new rows apply, and rows that
    // already match the roster are left untouched.
    await apply({ inserts, updates: [] }, result.report, unchanged)
  }

  async function apply(
    payload: { inserts: Employee[]; updates: Employee[] },
    report: RosterImportReport,
    unchanged = 0,
  ): Promise<void> {
    setApplying(true)
    const result = await applyRosterImport(payload)
    setApplying(false)
    if (!result.ok) {
      setFailure({ detail: result.detail, rowErrors: [] })
      return
    }
    roster.refresh()
    const pairingNoteCount = report.pairingNotes?.length ?? 0
    // The backend notes any count mismatch, more emails as well as fewer.
    const pairingSentence =
      pairingNoteCount > 0
        ? ` ${pairingNoteCount} row(s) have a different number of leader emails than names — stored as arrived; upload again with one email per name.`
        : ''
    const unchangedSentence =
      unchanged > 0
        ? ` ${unchanged} row(s) already match the roster — nothing to change.`
        : ''
    const scopeSentence = scopeSentences(report, result)
    notify(
      'success',
      describeImport(result.importedCount, result.updatedCount, report.duplicatesSkipped) +
        pairingSentence +
        unchangedSentence +
        scopeSentence,
    )
  }

  return (
    <AdminTemplate
      eyebrow="Admin · Upload"
      title="Employee data upload"
      lead="Upload employees using a roster CSV. Existing employees are matched by email, allowing you to review and update records or keep the existing details."
    >
      <CsvImportCard
        inFlight={analyzing || applying}
        onFileSelected={(file) => void analyzeFile(file)}
      />
      {!roster.loaded && roster.loading && rosterCountVisible ? (
        <p className="mono muted" style={{ fontSize: '8.8px', letterSpacing: '0.08em' }} role="status">
          <Skeleton height="8.8px" width="136px" />
        </p>
      ) : (
        <p className="mono muted" style={{ fontSize: '8.8px', letterSpacing: '0.08em' }}>
          CURRENT ROSTER · {roster.total} {roster.total === 1 ? 'EMPLOYEE' : 'EMPLOYEES'}
        </p>
      )}
      <ImportErrorDialog
        open={failure !== null}
        detail={failure?.detail ?? ''}
        rowErrors={failure?.rowErrors ?? []}
        onDismiss={() => setFailure(null)}
      />
      <ImportConflictDialog
        open={pendingConflicts !== null}
        conflicts={pendingConflicts?.conflicts ?? []}
        importSummary={pendingConflicts === null ? '' : describeAnalysis(pendingConflicts)}
        onConfirm={(updates) => {
          if (pendingConflicts === null) return
          const report = pendingConflicts
          const inserts = pendingInserts
          const unchanged = pendingUnchanged
          setPendingConflicts(null)
          void apply({ inserts, updates }, report, unchanged)
        }}
        onDismiss={() => setPendingConflicts(null)}
      />
    </AdminTemplate>
  )
}

/** The scope sentences the success toast carries when the signed-in
    admin's data scope set rows aside: foreign rows (their BU/BP/DH answer
    no token of the scope) and fence-post refusals (rows that would move a
    pinned dimension) never reach the roster — a scoped admin's 20-row
    file that adds 5 must not read as 15 lost rows. The analyze read is
    where the file's rows were measured, so it is the primary source; the
    apply's own counts are defense-in-depth over the payload and add on
    when non-zero — the two populations are disjoint, since rows the
    analyze set aside never ride the payload. */
function scopeSentences(
  analyze: {
    outOfScopeCount?: number
    boundaryChangedCount?: number
  },
  applied: {
    outOfScopeCount?: number
    boundaryChangedCount?: number
  },
): string {
  const outOfScope = (analyze.outOfScopeCount ?? 0) + (applied.outOfScopeCount ?? 0)
  const boundary = (analyze.boundaryChangedCount ?? 0) + (applied.boundaryChangedCount ?? 0)
  const parts: string[] = []
  if (outOfScope > 0) {
    parts.push(` ${outOfScope} row(s) lie outside your data scope — set aside, not applied.`)
  }
  if (boundary > 0) {
    parts.push(
      ` ${boundary} row(s) would move a dimension your scope pins — set aside, not applied.`,
    )
  }
  return parts.join('')
}

function describeImport(imported: number, updated: number, duplicates: number): string {
  const parts: string[] = []
  if (imported > 0) {
    parts.push(`${imported} ${imported === 1 ? 'employee added' : 'employees added'}`)
  }
  if (updated > 0) {
    parts.push(`${updated} ${updated === 1 ? 'employee updated' : 'employees updated'}`)
  }
  if (duplicates > 0) {
    parts.push(`${duplicates} duplicate ${duplicates === 1 ? 'email skipped' : 'emails skipped'}`)
  }
  return parts.length === 0
    ? 'Nothing changed — the roster already matches the file.'
    : `Roster updated: ${parts.join(', ')}.`
}

function describeAnalysis(report: RosterImportReport): string {
  const newEmployees = report.importedCount
  const collided = report.conflicts.length
  const scopeParts: string[] = []
  if ((report.outOfScopeCount ?? 0) > 0) {
    scopeParts.push(`${report.outOfScopeCount} outside your data scope`)
  }
  if ((report.boundaryChangedCount ?? 0) > 0) {
    scopeParts.push(`${report.boundaryChangedCount} that would move a dimension your scope pins`)
  }
  const scopeClause =
    scopeParts.length > 0 ? ` Another ${scopeParts.join(' and ')} — set aside, not applied.` : ''
  return `${newEmployees} new ${newEmployees === 1 ? 'employee will be added' : 'employees will be added'} and ${collided} ${collided === 1 ? 'employee already exists' : 'employees already exist'} — choose per employee whether to update or keep the stored record.${scopeClause}`
}
