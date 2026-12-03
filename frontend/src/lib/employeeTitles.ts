import type { Employee } from './types'

/** Long roster names cut at 16 characters — the display word every
    name-leading surface shows, with the full name as the span's title. */
export const NAME_DISPLAY_LIMIT = 16

export function truncateName(name: string): string {
  return name.length <= NAME_DISPLAY_LIMIT
    ? name
    : `${name.slice(0, NAME_DISPLAY_LIMIT)}...`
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
  status: 'Status',
  joiningDate: 'Date of Joining',
}
