import type { Employee } from './types'

/** Long roster names cut at 16 characters — the display word every
    name-leading surface shows, with the full name as the span's title. */
export const NAME_DISPLAY_LIMIT = 16

export function truncateName(name: string): string {
  return name.length <= NAME_DISPLAY_LIMIT
    ? name
    : `${name.slice(0, NAME_DISPLAY_LIMIT)}...`
}

/** A multi-value cell (comma-separated names, accounts, projects) reads as
    its FIRST value wherever a surface shows one line per employee — the
    Users and review tables, the session popover, the review PDF. The
    admin's profile card keeps the whole list, the way the CSV stores it. */
export function firstValue(cell: string): string {
  const first = cell.split(',')[0] ?? ''
  return first.trim()
}

/** Display title for each roster wire field (the camelCase keys of
    Employee, which the backend's changed-fields report names), in roster CSV
    column order. Every roster surface shows the same titles. */
export const EMPLOYEE_FIELD_TITLES: Readonly<Record<keyof Employee, string>> = {
  name: 'Name',
  employeeId: 'Employee ID',
  email: 'Email',
  designation: 'Designation',
  location: 'Location',
  org: 'Org',
  businessUnit: 'Business Unit',
  currentAccount: 'Current Account',
  project: 'Project',
  deliveryHead: 'Delivery Head',
  deliveryManager: 'Delivery Manager',
  businessPartner: 'Business Partner',
  reportingManager: 'Reporting Manager',
  reportingManagerEmail: 'Reporting Manager Email',
  deliveryManagerEmail: 'Delivery Manager Email',
  deliveryHeadEmail: 'Delivery Head Email',
  businessPartnerEmail: 'Business Partner Email',
  status: 'Status',
  joiningDate: 'Date of Joining',
}
