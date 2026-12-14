import { useState, type FormEvent, type MouseEvent } from 'react'
import { Button } from '../atoms/Button'
import { Input } from '../atoms/Input'
import { Card } from '../atoms/Card'
import { FormField } from '../molecules/FormField'
import {
  cycleSettingsToDraft,
  draftToCycleSettings,
  emptyCycleDraft,
  validateCycleSettings,
} from '../../lib/cycleValidation'
import type { CycleSettings } from '../../lib/types'

export interface CycleSettingsFormProps {
  initial: CycleSettings | null
  /** Saving goes to the API the page owns; the form reports both its own
      validation and the server's verdict inline (the context toast then
      confirms the accepted save). */
  onSave: (settings: CycleSettings) => Promise<{ ok: true } | { ok: false; detail: string }>
  /** The master-only write gate (the backend's PUT answers 403
      master_admin_required to a plain admin): a plain admin's form renders
      read-only — every field visible, none editable, no save button — so
      the dates are the console's shared facts, not a form they can half
      fill and lose. */
  readOnly?: boolean
}

export function CycleSettingsForm({ initial, onSave, readOnly = false }: CycleSettingsFormProps) {
  const [draft, setDraft] = useState(() =>
    initial === null ? emptyCycleDraft() : cycleSettingsToDraft(initial),
  )
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const validation = validateCycleSettings(draft)

  function update(field: keyof typeof draft, value: string) {
    setDraft((current) => ({ ...current, [field]: value }))
  }

  function openDatePicker(event: MouseEvent<HTMLInputElement>) {
    if (readOnly) return
    const input = event.currentTarget
    if (typeof input.showPicker === 'function') {
      input.showPicker()
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (readOnly || !validation.isValid) return
    setServerError(null)
    setSaving(true)
    const outcome = await onSave(draftToCycleSettings(draft))
    setSaving(false)
    if (outcome.ok === false) {
      setServerError(outcome.detail)
    }
  }

  return (
    <Card caption="Review cycle settings" captionAccent className="form-card">
      <form onSubmit={handleSubmit} noValidate>
        <div className="form-body">
          <div className="form-row">
            <FormField
              id="review-year"
              label="Review year"
              required
              error={validation.fieldErrors.reviewYear}
            >
              <Input
                id="review-year"
                type="number"
                value={draft.reviewYear}
                disabled={readOnly}
                onChange={(event) => update('reviewYear', event.target.value)}
              />
            </FormField>
          </div>
          <div className="form-row form-row--2">
            <FormField
              id="submission-deadline-date"
              label="Self-evaluation submission deadline (UTC)"
              required
              error={validation.fieldErrors.deadlineDate}
            >
              <Input
                id="submission-deadline-date"
                type="date"
                value={draft.deadlineDate}
                disabled={readOnly}
                onChange={(event) => update('deadlineDate', event.target.value)}
                onClick={openDatePicker}
              />
            </FormField>
            <FormField
              id="submission-deadline-time"
              label="Deadline time (UTC)"
              required
              error={validation.fieldErrors.deadlineTime}
            >
              <Input
                id="submission-deadline-time"
                type="time"
                value={draft.deadlineTime}
                disabled={readOnly}
                onChange={(event) => update('deadlineTime', event.target.value)}
                onClick={openDatePicker}
              />
            </FormField>
          </div>
          <div className="form-row form-row--2">
            <FormField
              id="goal-submission-deadline"
              label="Goal submission deadline"
              required
              error={validation.fieldErrors.goalDeadline}
            >
              <Input
                id="goal-submission-deadline"
                type="date"
                value={draft.goalDeadline}
                disabled={readOnly}
                onChange={(event) => update('goalDeadline', event.target.value)}
                onClick={openDatePicker}
              />
            </FormField>
            <FormField
              id="manager-review-start"
              label="Manager review start"
              required
              error={validation.fieldErrors.managerReviewStart}
            >
              <Input
                id="manager-review-start"
                type="date"
                value={draft.managerReviewStart}
                disabled={readOnly}
                onChange={(event) => update('managerReviewStart', event.target.value)}
                onClick={openDatePicker}
              />
            </FormField>
          </div>
          <p className="muted">
            After the goal submission deadline employees can no longer add or edit their
            forward commitments — even after submitting the self-evaluation, goal setting
            stays editable only up to this day.
          </p>
          <div className="form-row form-row--2">
            <FormField
              id="manager-review-end"
              label="Manager review end"
              required
              error={validation.fieldErrors.managerReviewEnd}
            >
              <Input
                id="manager-review-end"
                type="date"
                value={draft.managerReviewEnd}
                disabled={readOnly}
                onChange={(event) => update('managerReviewEnd', event.target.value)}
                onClick={openDatePicker}
              />
            </FormField>
            <FormField
              id="hr-approval-release-by"
              label="HR approval & release by"
              required
              error={validation.fieldErrors.hrApprovalReleaseBy}
            >
              <Input
                id="hr-approval-release-by"
                type="date"
                value={draft.hrApprovalReleaseBy}
                disabled={readOnly}
                onChange={(event) => update('hrApprovalReleaseBy', event.target.value)}
                onClick={openDatePicker}
              />
            </FormField>
            {validation.dateError ? (
              <span className="form-date-error" role="alert">
                {validation.dateError}
              </span>
            ) : null}
          </div>
          <div className="form-row">
            <FormField
              id="employee-eligibility-date"
              label="Employee eligibility date"
              required
              error={validation.fieldErrors.eligibilityDate}
            >
              <Input
                id="employee-eligibility-date"
                type="date"
                value={draft.eligibilityDate}
                disabled={readOnly}
                onChange={(event) => update('eligibilityDate', event.target.value)}
                onClick={openDatePicker}
              />
            </FormField>
            <p className="muted">
              Employees whose Date of Joining comes after this date cannot access
              this review cycle — they will instead see the next-cycle welcome.
            </p>
          </div>
          {serverError ? (
            <p className="form-date-error" role="alert">
              {serverError}
            </p>
          ) : null}
          {readOnly ? (
            <p className="muted" style={{ marginBottom: 0 }}>
              Viewing read-only — only master administrators can change these settings. Ask a
              master administrator to adjust a deadline.
            </p>
          ) : null}
        </div>
        {!readOnly ? (
          <div className="form-actions">
            <Button type="submit" disabled={!validation.isValid || saving} busy={saving}>
              Save cycle settings
            </Button>
          </div>
        ) : null}
      </form>
    </Card>
  )
}
