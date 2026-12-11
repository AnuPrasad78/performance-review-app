import type { Employee } from './types'

/** The exact roster CSV contract (see POST /api/employees/import): header
    order, wire field per column, and the empty cells an export must keep so
    a download round-trips through the upload. Internal table columns only —
    nothing from the employees row beyond the roster's 19 fields. */
export const ROSTER_CSV: ReadonlyArray<{ header: string; field: keyof Employee }> = [
  { header: 'Employee ID', field: 'employeeId' },
  { header: 'Employee Name', field: 'name' },
  { header: 'Email', field: 'email' },
  { header: 'Designation', field: 'designation' },
  { header: 'Date of Joining', field: 'joiningDate' },
  { header: 'Location', field: 'location' },
  { header: 'Org', field: 'org' },
  { header: 'Business Unit', field: 'businessUnit' },
  { header: 'Current Account', field: 'currentAccount' },
  { header: 'Project', field: 'project' },
  { header: 'Reporting Manager', field: 'reportingManager' },
  { header: 'Reporting Manager Email', field: 'reportingManagerEmail' },
  { header: 'Delivery Manager', field: 'deliveryManager' },
  { header: 'Delivery Manager Email', field: 'deliveryManagerEmail' },
  { header: 'Delivery Head', field: 'deliveryHead' },
  { header: 'Delivery Head Email', field: 'deliveryHeadEmail' },
  { header: 'Business Partner', field: 'businessPartner' },
  { header: 'Business Partner Email', field: 'businessPartnerEmail' },
  { header: 'Status', field: 'status' },
]

export const ROSTER_CSV_HEADERS: readonly string[] = ROSTER_CSV.map(({ header }) => header)

/** One employee as a CSV row in the contract's column order. */
export function employeeCsvRow(employee: Employee): readonly string[] {
  return ROSTER_CSV.map(({ field }) => employee[field])
}
