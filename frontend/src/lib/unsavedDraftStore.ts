import type { SelfEvaluationPartial } from './types'

/** Self-evaluation edits the server refused because the session had expired,
    held until the same employee signs back in to this tab.

    sessionStorage, not localStorage: review text is confidential, so it is
    scoped to the one tab that typed it and dies with that tab — it survives
    the sign-in round trip (form or SSO redirect) and nothing longer. */
export interface UnsavedDraft {
  /** The record's lastSavedAt when the refused save was attempted. A server
      record saved since (another device) means this draft is stale. */
  baselineSavedAt: string | null
  payload: SelfEvaluationPartial
}

const KEY_PREFIX = 'performance-review.unsaved-draft.v1:'

function keyFor(email: string): string {
  return `${KEY_PREFIX}${email.trim().toLowerCase()}`
}

function draftShape(value: unknown): UnsavedDraft | null {
  if (typeof value !== 'object' || value === null) return null
  const candidate = value as Record<string, unknown>
  const baseline = candidate.baselineSavedAt
  if (baseline !== null && typeof baseline !== 'string') return null
  if (typeof candidate.payload !== 'object' || candidate.payload === null) return null
  return { baselineSavedAt: baseline, payload: candidate.payload as SelfEvaluationPartial }
}

export function holdUnsavedDraft(email: string, draft: UnsavedDraft): void {
  try {
    window.sessionStorage.setItem(keyFor(email), JSON.stringify(draft))
  } catch {
    // Storage full or disabled: the edits stay on screen until the redirect,
    // which is all the page could offer before this store existed.
  }
}

/** Read-and-remove: a held draft is offered back exactly once. */
export function takeUnsavedDraft(email: string): UnsavedDraft | null {
  let raw: string | null = null
  try {
    raw = window.sessionStorage.getItem(keyFor(email))
    window.sessionStorage.removeItem(keyFor(email))
  } catch {
    return null
  }
  if (raw === null) return null
  try {
    return draftShape(JSON.parse(raw))
  } catch {
    return null
  }
}

export function clearUnsavedDrafts(): void {
  try {
    const keys: string[] = []
    for (let index = 0; index < window.sessionStorage.length; index += 1) {
      const key = window.sessionStorage.key(index)
      if (key?.startsWith(KEY_PREFIX)) keys.push(key)
    }
    for (const key of keys) window.sessionStorage.removeItem(key)
  } catch {
    // Nothing held if storage is unavailable.
  }
}
