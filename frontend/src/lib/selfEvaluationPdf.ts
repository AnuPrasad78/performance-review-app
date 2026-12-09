/** Client-side PDF export of the employee's evaluation — composed from the
    record the browser already holds; no backend involvement. jsPDF draws the
    pages; layout is A4 with fixed margins and a manual page-break cursor.

    One renderer serves every download: the employee dashboard's sign-off copy
    (draft + manager comments) and the admin review downloads (the wire's
    document, manager columns excluded) compose a ReviewPdfDocument and share
    renderReviewPdf, so individual and bulk exports are pixel-identical. */

import { jsPDF } from 'jspdf'
import logoUrl from '../assets/emids-logo.svg'
import { QUESTION_LABELS, RATING_SCALE_REFERENCE, REVIEW_QUESTIONS } from './selfEvaluationContent'
import { formatIsoDate } from './dates'
import type {
  Employee,
  SelfEvaluationDraft,
  SelfEvaluationWire,
} from './types'
import { firstValue } from './employeeTitles'

const A4_WIDTH_MM = 210
const A4_HEIGHT_MM = 297
const MARGIN_MM = 18
const PAGE_BOTTOM_MM = 276

/** The mail chrome's palette (services/mail.py) — the downloaded PDF carries
    the same header and footer so a printed copy reads like the email. */
const MAIL_ACCENT = { r: 87, g: 166, b: 179 }
const MAIL_DARK = 27
const MAIL_MUTE = { r: 143, g: 161, b: 168 }

const HEADER_BAND_MM = 16.4
const HEADER_RULE_MM = 1.2
const HEADER_FOOT_MM = 0.7
const HEADER_HEIGHT_MM = HEADER_BAND_MM + HEADER_RULE_MM + HEADER_FOOT_MM
const CONTENT_TOP_MM = HEADER_HEIGHT_MM + 10

const FOOTER_HEIGHT_MM = 14

/** The lockup's mark viewBox region (x 0–254.96 of 1200.15) and its drawn
    height at that region — the glyph proportions the band image carries. */
const MARK_REGION_RATIO = 254.96 / 212.82
const PT_TO_MM = 25.4 / 72
const PX_MM = 25.4 / 96
const FOOTER_WORDMARK_PT = 16
const MARK_FOOTER_HEIGHT_MM = FOOTER_WORDMARK_PT * 0.72 * PT_TO_MM
const FOOTER_COPY_PT = 12
/** The mail chrome's wordmark is 24px; the lockup geometry (icon hang, gap,
    tracking) routes through its caps so the two chromes stay in step. */
const wordmarkCapsMm = (): number => 24 * 0.75 * 0.72 * PT_TO_MM

/** One raster per session: jsPDF cannot take SVG, so the lockup's mark is the
    brand asset drawn on a canvas and cached as a data URL. The image wait is
    raced against a short ceiling — an environment where the asset never
    loads (tests) keeps every download working, just text-only. */
const markWidth = (heightMm: number): number => heightMm * MARK_REGION_RATIO
let markCache: string | null = null

async function emidsMarkPng(): Promise<string | null> {
  if (markCache !== null) return markCache === '' ? null : markCache
  try {
    const image = new Image()
    const decoded = new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('logo asset unavailable'))
    })
    image.src = logoUrl
    const ceiling = new Promise<void>((_, reject) =>
      setTimeout(() => reject(new Error('logo load ceiling')), 300),
    )
    await Promise.race([decoded, ceiling])
    if (!(image.naturalWidth > 0)) {
      throw new Error('logo asset decoded empty')
    }
    const scale = 2
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(254.96 * scale)
    canvas.height = Math.round(212.82 * scale)
    const context = canvas.getContext('2d')
    if (context === null) {
      throw new Error('canvas unavailable')
    }
    context.drawImage(
      image,
      0,
      0,
      254.96,
      212.82,
      0,
      0,
      canvas.width,
      canvas.height,
    )
    markCache = canvas.toDataURL('image/png')
  } catch {
    markCache = ''
  }
  return markCache === '' ? null : markCache
}

export interface ReviewPdfQuestion {
  label: string
  question: string
  employeeResponse: string
  managerComment: string | null
}

export interface ReviewPdfDocument {
  employee: Employee
  questions: readonly ReviewPdfQuestion[]
  overallRating: number | null
  overallSummary: string
  commitments: readonly { commitment: string; support: string }[]
}

/** The employee dashboard's composition: the draft's fixed questions with
    whatever manager comments the record carries, signed off by its own read. */
function documentFromDraft(draft: SelfEvaluationDraft): ReviewPdfDocument {
  return {
    employee: draft.employee,
    questions: draft.questions.map((question) => ({
      label: QUESTION_LABELS[question.id],
      question: question.question,
      employeeResponse: question.employeeResponse,
      managerComment: question.managerComment,
    })),
    overallRating: draft.overallRating,
    overallSummary: draft.overallSummary,
    commitments: draft.commitments,
  }
}

/** The admin review document's composition: the fixed 2026 questions fed from
    the wire's positional answers, forward commitments as stored, and no
    manager columns — the review PDF the admin downloads covers the
    self-evaluation alone. */
export function reviewDocument(wire: SelfEvaluationWire): ReviewPdfDocument {
  return {
    employee: wire.employee,
    questions: REVIEW_QUESTIONS.map((question) => ({
      label: QUESTION_LABELS[question.id],
      question: question.question,
      employeeResponse: wire.responses[question.id],
      managerComment: null,
    })),
    overallRating: wire.overallRating,
    overallSummary: wire.overallSummary,
    commitments: wire.forwardCommitments,
  }
}

async function renderReviewPdf(
  document: ReviewPdfDocument,
  signedAt: string | null,
  caption: string,
): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' })
  const contentWidth = A4_WIDTH_MM - MARGIN_MM * 2
  let y = CONTENT_TOP_MM

  const mark = await emidsMarkPng()

  const drawHeader = (): void => {
    doc.setFillColor(MAIL_ACCENT.r, MAIL_ACCENT.g, MAIL_ACCENT.b)
    doc.rect(0, 0, A4_WIDTH_MM, HEADER_RULE_MM, 'F')
    doc.setFillColor(MAIL_DARK, MAIL_DARK, MAIL_DARK)
    doc.rect(0, HEADER_RULE_MM, A4_WIDTH_MM, HEADER_BAND_MM, 'F')
    doc.setFillColor(MAIL_ACCENT.r, MAIL_ACCENT.g, MAIL_ACCENT.b)
    doc.rect(0, HEADER_RULE_MM + HEADER_BAND_MM, A4_WIDTH_MM, HEADER_FOOT_MM, 'F')

    const bandCenter = HEADER_RULE_MM + HEADER_BAND_MM / 2
    // The mail's header lockup, at one CSS px = PX_MM: a 25×20px mark hung
    // 2px under the 24px wordmark's baseline (vertical-align:-2px), a 10px
    // gap, .08em tracking — so the PDF band reads like the mail's.
    const baseline = bandCenter + (wordmarkCapsMm() / 2)
    let textX = MARGIN_MM
    if (mark !== null) {
      const height = 20 * PX_MM
      const width = markWidth(height)
      doc.addImage(mark, 'png', MARGIN_MM, baseline + (2 * PX_MM) - height, width, height)
      textX = MARGIN_MM + width + (10 * PX_MM)
    }
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(18)
    doc.setCharSpace(0.08 * 24 * PX_MM)
    doc.text('EMIDS', textX, baseline)
    doc.setCharSpace(0)

    doc.setFont('helvetica', 'bold')
    doc.setFontSize(11)
    doc.setTextColor(MAIL_ACCENT.r, MAIL_ACCENT.g, MAIL_ACCENT.b)
    doc.text('Annual Performance Review', A4_WIDTH_MM - MARGIN_MM, bandCenter - 1.4, {
      align: 'right',
    })
    doc.setFont('helvetica', 'normal')
    doc.setFontSize(7.5)
    doc.setTextColor(MAIL_MUTE.r, MAIL_MUTE.g, MAIL_MUTE.b)
    doc.text(caption, A4_WIDTH_MM - MARGIN_MM, bandCenter + 5, { align: 'right' })
    doc.setTextColor(0, 0, 0)
  }

  const drawFooter = (): void => {
    const bandTop = A4_HEIGHT_MM - FOOTER_HEIGHT_MM
    doc.setFillColor(MAIL_ACCENT.r, MAIL_ACCENT.g, MAIL_ACCENT.b)
    doc.rect(0, bandTop, A4_WIDTH_MM, HEADER_FOOT_MM, 'F')
    doc.setFillColor(MAIL_DARK, MAIL_DARK, MAIL_DARK)
    doc.rect(0, bandTop + HEADER_FOOT_MM, A4_WIDTH_MM, FOOTER_HEIGHT_MM - HEADER_FOOT_MM, 'F')

    const bandCenter = bandTop + FOOTER_HEIGHT_MM / 2
    // The mail's footer band, measured off footer-band.png in wordmark-em:
    // the mark bottoms out ON the baseline (caps-size), a .26em gap carries
    // the .08em-tracked wordmark, a separator stands .5em after it spanning
    // .85em above to .17em below the baseline, and the copyright line shares
    // that baseline at .76em.
    const em = FOOTER_WORDMARK_PT * PT_TO_MM
    const capsHeight = MARK_FOOTER_HEIGHT_MM
    const baseline = bandCenter + capsHeight / 2
    const tracking = 0.08 * FOOTER_WORDMARK_PT * PT_TO_MM
    let textX = MARGIN_MM
    if (mark !== null) {
      const width = markWidth(capsHeight)
      doc.addImage(mark, 'png', MARGIN_MM, baseline - capsHeight, width, capsHeight)
      textX = MARGIN_MM + width + 0.265 * em
    }
    doc.setTextColor(255, 255, 255)
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(FOOTER_WORDMARK_PT)
    doc.setCharSpace(tracking)
    doc.text('EMIDS', textX, baseline)
    doc.setCharSpace(0)

    const lockupEnd = textX + doc.getTextWidth('EMIDS') + tracking
    doc.setDrawColor(MAIL_ACCENT.r, MAIL_ACCENT.g, MAIL_ACCENT.b)
    doc.setLineWidth(0.4)
    doc.line(lockupEnd + 0.505 * em, baseline - 0.845 * em, lockupEnd + 0.505 * em, baseline + 0.167 * em)

    doc.setFont('helvetica', 'normal')
    doc.setFontSize(FOOTER_COPY_PT)
    doc.setTextColor(MAIL_ACCENT.r, MAIL_ACCENT.g, MAIL_ACCENT.b)
    doc.text('All Rights Reserved. Copyright © Emids', lockupEnd + 1.034 * em, baseline)
    doc.setTextColor(0, 0, 0)
  }

  const pageBreak = (): void => {
    drawFooter()
    doc.addPage()
    drawHeader()
    y = CONTENT_TOP_MM
  }

  const text = (value: string, size: number, weight: 'normal' | 'bold' = 'normal'): void => {
    doc.setFont('helvetica', weight)
    doc.setFontSize(size)
    const lines = doc.splitTextToSize(value, contentWidth)
    if (y + lines.length * (size * 0.42) > PAGE_BOTTOM_MM) {
      pageBreak()
    }
    doc.text(lines, MARGIN_MM, y)
    y += lines.length * (size * 0.42) + 4
  }

  const sectionGap = (): void => {
    y += 2
    if (y > PAGE_BOTTOM_MM) {
      pageBreak()
    }
  }

  drawHeader()

  const identityRows: readonly (readonly [string, string])[] = [
    // The PDF lays these out in the employee preview's own two-column order,
    // so the downloaded copy reads exactly like the screen it renders.
    ['Employee ID', document.employee.employeeId],
    ['Name', document.employee.name],
    ['Designation', document.employee.designation],
    ['Location', document.employee.location],
    ['Org', document.employee.org],
    ['Current account', firstValue(document.employee.currentAccount)],
    ['Project', firstValue(document.employee.project)],
    ['Reporting manager', firstValue(document.employee.reportingManager)],
    ['Delivery Head', firstValue(document.employee.deliveryHead)],
    ['Business Partner', firstValue(document.employee.businessPartner)],
    ['Performance review period', '  1-Jan-2026 to 31-Dec-2026'],
  ]
  for (const [label, value] of identityRows) {
    if (y > PAGE_BOTTOM_MM) {
      pageBreak()
    }
    doc.setFont('helvetica', 'bold')
    doc.setFontSize(9)
    doc.text(`${label}:`, MARGIN_MM, y)
    doc.setFont('helvetica', 'normal')
    doc.text(value, MARGIN_MM + 40, y)
    y += 5.5
  }
  sectionGap()

  for (const question of document.questions) {
    text(`${question.label}. ${question.question}`, 10.5, 'bold')
    text(question.employeeResponse, 9.5)
    if (question.managerComment !== null && question.managerComment.trim() !== '') {
      text('Manager comment', 9.5, 'bold')
      text(question.managerComment, 9.5)
    }
    sectionGap()
  }

  const rating = RATING_SCALE_REFERENCE.find((entry) => entry.value === document.overallRating)
  text('Overall self-rating', 10.5, 'bold')
  if (document.overallRating === null || rating === undefined) {
    text('Not given.', 9.5)
  } else {
    text(`${document.overallRating} — ${rating.name}`, 9.5)
  }
  text('Overall comments', 10.5, 'bold')
  text(document.overallSummary, 9.5)
  sectionGap()

  const filledCommitments = document.commitments.filter((one) => one.commitment.trim() !== '')
  if (filledCommitments.length > 0) {
    text('Forward commitments for 2027', 10.5, 'bold')
    for (const [index, commitment] of filledCommitments.entries()) {
      text(`Commitment ${index + 1}`, 9.5, 'bold')
      text(commitment.commitment, 9.5)
      if (commitment.support.trim() !== '') {
        text(`Support required: ${commitment.support}`, 9.5)
      }
      sectionGap()
    }
  }

  text('Employee sign-off', 10.5, 'bold')
  text(`${document.employee.name} — ${formatIsoDate(signedAt ?? '') || 'Not signed'}`, 9.5)

  drawFooter()
  return doc
}

export async function downloadSelfEvaluationPdf(
  draft: SelfEvaluationDraft,
  signedAt: string | null,
  fileNameBase: string,
): Promise<void> {
  ;(await renderReviewPdf(
    documentFromDraft(draft),
    signedAt,
    'Employee Self-Evaluation & Manager Assessment',
  )).save(`${fileNameBase}_${draft.employee.name}_${draft.employee.employeeId}.pdf`)
}

/** The admin review PDF, as a Blob: the single format both the profile card's
    individual download and the bulk ZIP stream through. */
export async function selfEvaluationPdfBlob(wire: SelfEvaluationWire): Promise<Blob> {
  const doc = await renderReviewPdf(reviewDocument(wire), wire.employeeSignedAt, 'Employee Self-Evaluation')
  return doc.output('blob') as Blob
}
