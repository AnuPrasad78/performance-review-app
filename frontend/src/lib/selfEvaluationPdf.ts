/** Client-side PDF export of the employee's evaluation — composed from the
    record the browser already holds; no backend involvement. jsPDF draws the
    pages; layout is measured in millimetres with a manual page-break cursor.

    One renderer serves every download: the employee dashboard's sign-off copy
    (draft + manager comments) and the admin review downloads (the wire's
    document, manager columns excluded) compose a ReviewPdfDocument and share
    renderReviewPdf, so individual and bulk exports are pixel-identical.

    The layout mirrors the approved design document (.scratch/pdf-design) —
    US Letter in 1in margins, a white header banded by hairlines, and a mono
    footer strip whose right cell counts "PAGE n / n". */

import { jsPDF } from 'jspdf'
import logoUrl from '../assets/emids-logo.svg'
import { QUESTION_LABELS, RATING_SCALE_REFERENCE, REVIEW_QUESTIONS } from './selfEvaluationContent'
import type {
  Employee,
  SelfEvaluationDraft,
  SelfEvaluationWire,
} from './types'
import { firstValue } from './employeeTitles'

const PAGE_W_MM = 215.9
const PAGE_H_MM = 279.4
const MARGIN_MM = 25.4
const PAGE_BOTTOM_MM = PAGE_H_MM - 19.05
const CONTENT_W_MM = PAGE_W_MM - MARGIN_MM * 2

/** Font sizes arrive in pt; the vertical rhythm below carries the design's
    Word spacing (twips become pt at 20:1, pt becomes mm at 25.4/72). */
const PT_MM = 25.4 / 72
const pt = (value: number): number => value * PT_MM
const tw = (value: number): number => value * PT_MM / 20

/** The design palette — the document's own fills and theme tints. */
const INK = { r: 14, g: 14, b: 14 }
const ACCENT = { r: 71, g: 162, b: 176 } // 47A2B0
const TEAL_DARK = { r: 42, g: 118, b: 130 } // 2A7682
const HEADER_RULE = { r: 220, g: 220, b: 214 } // DCDCD6
const FOOTER_RULE = { r: 142, g: 200, b: 209 } // 8EC8D1
const LABEL_FILL = { r: 203, g: 233, b: 238 } // CBE9EE
const EYEBROW_INK = { r: 89, g: 89, b: 89 } // 595959

const HEADER_TOP_MM = 12.5 // 708 twips below the paper edge
const HEADER_RULE_MM = 24.2 // lands just above the 1in text margin
/** The design's lockup extents (895350×161925 EMU) in millimetres. */
const LOCKUP_W_MM = 24.871
const LOCKUP_H_MM = 4.498
const EYEBROW = 'AI · ENGINEERING · PLATFORMS'
const EYEBROW_SIZE = 7
const EYEBROW_FONT = 'APConsolas'
/** Word tracks the eyebrow +2pt on Consolas. On the JetBrains Mono
    fallback the wider 0.6 em advance gets that difference taken back
    off the tracking, so both faces render the same pitch and reach. */
const EYEBROW_TRACK_MM = pt(2)
const EYEBROW_TRACK_FALLBACK_MM = pt(2) - pt(7) * (0.6 - 0.5498046875)

/** The footer strip: three mono labels riding above a teal rule, bottom
    edge of the text anchor at Word's 708-twip footer distance. */
const FOOTER_RULE_MM = PAGE_H_MM - 12.49
const FOOTER_BASELINE_MM = PAGE_H_MM - 14.25
const FOOTER_SIZE = 7
const FOOTER_TOP_LABEL = 'ANNUAL PERFORMANCE REVIEW'
const FOOTER_SUB_LABEL = 'EMPLOYEE SELF-EVALUATION'
const FOOTER_THIRD_MM = CONTENT_W_MM / 3

/** Body rhythm. */
const BODY_LH = 1.25 // the theme's line 300
const SINGLE_LH = 1.0 // the workshop paragraphs' line 240
const BLANK_BODY_GAP = tw(240) + tw(160)

/** One raster per session: jsPDF cannot take SVG, so the full brand lockup
    (mark + wordmark) is drawn on a canvas and cached as a data URL. The
    image wait is raced against a short ceiling — an environment where the
    asset never loads (tests) keeps every download working, just text-only. */
let lockupCache: string | null = null

async function emidsLockupPng(): Promise<string | null> {
  if (lockupCache !== null) return lockupCache === '' ? null : lockupCache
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
    canvas.width = Math.round(1200.15 * scale)
    canvas.height = Math.round(212.82 * scale)
    const context = canvas.getContext('2d')
    if (context === null) {
      throw new Error('canvas unavailable')
    }
    context.drawImage(image, 0, 0, 1200.15, 212.82, 0, 0, canvas.width, canvas.height)
    lockupCache = canvas.toDataURL('image/png')
  } catch {
    lockupCache = ''
  }
  return lockupCache === '' ? null : lockupCache
}

/** The design document's faces are real fonts, so jsPDF embeds the TTFs the
    repo carries: Aptos for text once the maintainer supplies the files, and
    JetBrains Mono (OFL) for every mono strip. A face the repo lacks falls
    back to the built-in stand-in — a missing asset never blocks a download. */
const TEXT_FONT = 'APText'
const MONO_FONT = 'APMono'

async function fetchTtf(url: string): Promise<string | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const bytes = new Uint8Array(await response.arrayBuffer())
    // The sfnt magic guards against a dev server falling back to HTML for a
    // font the repo does not carry yet — a 200 body of markup must not reach
    // jsPDF's parser.
    const sfnt =
      (bytes[0] === 0 && bytes[1] === 1 && bytes[2] === 0 && bytes[3] === 0) ||
      (bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f)
    if (!sfnt || bytes.length < 12) return null
    let binary = ''
    for (let index = 0; index < bytes.length; index += 0x8000) {
      binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
    }
    return btoa(binary)
  } catch {
    return null
  }
}

async function registerFamily(
  doc: jsPDF,
  name: string,
  regular: string | null,
  bold: string | null,
): Promise<void> {
  if (regular === null && bold === null) return
  const regularData = regular ?? bold ?? null
  const boldData = bold ?? regular ?? null
  if (regularData !== null) {
    doc.addFileToVFS(`${name}-R.ttf`, regularData)
    doc.addFont(`${name}-R.ttf`, name, 'normal')
  }
  if (boldData !== null) {
    doc.addFileToVFS(`${name}-B.ttf`, boldData)
    doc.addFont(`${name}-B.ttf`, name, 'bold')
  }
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
    whatever manager comments the record carries. */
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

interface Faces {
  font: string
  mono: string
  eyebrow: string
  eyebrowTrackMm: number
}

interface Flow {
  doc: jsPDF
  faces: Faces
  y: number
}

interface ParagraphOptions {
  size: number
  lineHeightFactor?: number
  before?: number
  after?: number
  bold?: boolean
  color?: { r: number; g: number; b: number }
  justify?: boolean
  mono?: boolean
  wrap?: boolean
}

function setFace(
  flow: Flow,
  mono: boolean,
  bold: boolean,
  size: number,
  color: { r: number; g: number; b: number },
): void {
  flow.doc.setFont(mono ? flow.faces.mono : flow.faces.font, bold ? 'bold' : 'normal')
  flow.doc.setFontSize(size)
  flow.doc.setTextColor(color.r, color.g, color.b)
}

/** One justified line, spread word by word — jsPDF's own 'justify' only
    stretches multi-line calls, and every line here is drawn alone. */
function justifyLine(flow: Flow, words: string[], x: number, y: number): void {
  if (words.length < 2) {
    flow.doc.text(words.join(' '), x, y)
    return
  }
  const spaceWidth = flow.doc.getTextWidth(' ')
  const wordsWidth = words.reduce((sum, word) => sum + flow.doc.getTextWidth(word), 0)
  const extra = (CONTENT_W_MM - wordsWidth - spaceWidth * (words.length - 1)) / (words.length - 1)
  let cursor = x
  for (const word of words) {
    flow.doc.text(word, cursor, y)
    cursor += flow.doc.getTextWidth(word) + spaceWidth + extra
  }
}

/** Draws one design paragraph from the flow cursor, Word spacing preserved:
    1in page margins, the optional justified edges, and lines split with the
    font they will draw in. Lines flow across the page bottom instead of
    jumping the whole block there. */
function paragraph(flow: Flow, text: string | string[], options: ParagraphOptions): void {
  const size = options.size
  setFace(flow, options.mono === true, options.bold === true, size, options.color ?? INK)
  const lh = options.lineHeightFactor ?? BODY_LH
  const lineStep = pt(size * lh)
  const lines =
    typeof text === 'string'
      ? (flow.doc.splitTextToSize(text, CONTENT_W_MM) as string[])
      : text
  if (options.before !== undefined) flow.y += tw(options.before)
  for (const [index, line] of lines.entries()) {
    if (flow.y + lineStep > PAGE_BOTTOM_MM) {
      flow.doc.addPage()
      flow.y = MARGIN_MM
    }
    if (options.justify === true && index < lines.length - 1 && line.trim() !== '') {
      justifyLine(flow, line.split(/\s+/), MARGIN_MM, flow.y + pt(size) * 0.75)
    } else {
      flow.doc.text(line, MARGIN_MM, flow.y + pt(size) * 0.75)
    }
    flow.y += lineStep
  }
  if (options.after !== undefined) flow.y += tw(options.after)
}

/** The identity table: eleven rows, the left label cell washed with the
    design's CBE9EE, a full TableGrid of 0.5pt ink rules around every cell —
    including each row's left and right edges, every page a row lands on. */
function identityTable(flow: Flow, employee: Employee): void {
  const rows: readonly (readonly [string, string])[] = [
    ['Employee ID', employee.employeeId],
    ['Name', employee.name],
    ['Designation', employee.designation],
    ['Location', employee.location],
    ['Org', employee.org],
    ['Current Account', firstValue(employee.currentAccount)],
    ['Project', firstValue(employee.project)],
    ['Reporting Manager', firstValue(employee.reportingManager)],
    ['Delivery Head', firstValue(employee.deliveryHead)],
    ['Business Partner', firstValue(employee.businessPartner)],
    ['Performance Review Period', 'Jan. 1, 2026 to Dec. 31, 2026'],
  ]
  const leftWidth = (4713 / 9350) * CONTENT_W_MM
  const columnSplit = MARGIN_MM + leftWidth
  const cellPad = 1.905 // 108 twips, the Normal table's default
  const padTop = tw(120)
  const rowHeight = padTop + pt(11 * BODY_LH) + tw(160)

  interface Row { page: number; top: number }
  const drawn: Row[] = []
  for (const [label, value] of rows) {
    if (flow.y + rowHeight > PAGE_BOTTOM_MM) {
      flow.doc.addPage()
      flow.y = MARGIN_MM
    }
    drawn.push({ page: flow.doc.getNumberOfPages(), top: flow.y })
    flow.doc.setFillColor(LABEL_FILL.r, LABEL_FILL.g, LABEL_FILL.b)
    flow.doc.rect(MARGIN_MM, flow.y, leftWidth, rowHeight, 'F')
    setFace(flow, false, true, 11, INK)
    flow.doc.text(label, MARGIN_MM + cellPad, flow.y + padTop + pt(11) * 0.75)
    setFace(flow, false, false, 11, INK)
    flow.doc.text(value, columnSplit + cellPad, flow.y + padTop + pt(11) * 0.75)
    flow.y += rowHeight
  }
  flow.doc.setDrawColor(INK.r, INK.g, INK.b)
  flow.doc.setLineWidth(0.176)
  for (const row of drawn) {
    flow.doc.setPage(row.page)
    flow.doc.line(MARGIN_MM, row.top, PAGE_W_MM - MARGIN_MM, row.top)
    flow.doc.line(MARGIN_MM, row.top, MARGIN_MM, row.top + rowHeight)
    flow.doc.line(PAGE_W_MM - MARGIN_MM, row.top, PAGE_W_MM - MARGIN_MM, row.top + rowHeight)
    flow.doc.line(columnSplit, row.top, columnSplit, row.top + rowHeight)
  }
  const last = drawn.at(-1)
  if (last === undefined) return
  flow.doc.setPage(last.page)
  flow.doc.line(MARGIN_MM, last.top + rowHeight, PAGE_W_MM - MARGIN_MM, last.top + rowHeight)
  flow.y += BLANK_BODY_GAP
}

/** Header and footer of one page, drawn after the flow so the page count is
    final; the body never writes inside the reserved strips. */
function drawPageChrome(
  doc: jsPDF,
  faces: Faces,
  lockup: string | null,
  pageNumber: number,
  total: number,
): void {
  doc.setPage(pageNumber)
  // Header: lockup left, eyebrow right, hairline beneath.
  if (lockup !== null) {
    doc.addImage(lockup, 'PNG', MARGIN_MM, HEADER_TOP_MM, LOCKUP_W_MM, LOCKUP_H_MM)
  }
  doc.setFont(faces.eyebrow, 'normal')
  doc.setFontSize(EYEBROW_SIZE)
  doc.setTextColor(EYEBROW_INK.r, EYEBROW_INK.g, EYEBROW_INK.b)
  // jsPDF's align:'right' mis-measures a tracked line — its TTF width table
  // treats the charSpace option as font-unit scaled — so the eyebrow is
  // placed glyph by glyph: tracking between chars, flush at the right margin.
  const eyebrowChars = [...EYEBROW]
  let eyebrowCursor =
    PAGE_W_MM -
    MARGIN_MM -
    (eyebrowChars.reduce((sum, ch) => sum + doc.getTextWidth(ch), 0) +
      faces.eyebrowTrackMm * (eyebrowChars.length - 1))
  for (const ch of eyebrowChars) {
    doc.text(ch, eyebrowCursor, HEADER_TOP_MM + LOCKUP_H_MM / 2 + 0.9)
    eyebrowCursor += doc.getTextWidth(ch) + faces.eyebrowTrackMm
  }
  doc.setDrawColor(HEADER_RULE.r, HEADER_RULE.g, HEADER_RULE.b)
  doc.setLineWidth(0.176)
  doc.line(MARGIN_MM, HEADER_RULE_MM, PAGE_W_MM - MARGIN_MM, HEADER_RULE_MM)

  // Footer: two document labels at the left and centre thirds, the page
  // pair at the right edge, all above a single teal rule.
  doc.setDrawColor(FOOTER_RULE.r, FOOTER_RULE.g, FOOTER_RULE.b)
  doc.line(MARGIN_MM, FOOTER_RULE_MM, PAGE_W_MM - MARGIN_MM, FOOTER_RULE_MM)
  doc.setFont(faces.mono, 'normal')
  doc.setFontSize(FOOTER_SIZE)
  doc.setTextColor(INK.r, INK.g, INK.b)
  doc.text(FOOTER_TOP_LABEL, MARGIN_MM, FOOTER_BASELINE_MM)
  doc.text(FOOTER_SUB_LABEL, MARGIN_MM + FOOTER_THIRD_MM, FOOTER_BASELINE_MM)
  doc.text(`PAGE ${pageNumber} / ${total}`, PAGE_W_MM - MARGIN_MM, FOOTER_BASELINE_MM, {
    align: 'right',
  })
}

async function renderReviewPdf(review: ReviewPdfDocument): Promise<jsPDF> {
  const doc = new jsPDF({ unit: 'mm', format: 'letter' })
  const [text, textBold, mono, monoBold, eyeBrow] = await Promise.all([
    fetchTtf(new URL('../assets/fonts/Aptos-Regular.ttf', import.meta.url).href),
    fetchTtf(new URL('../assets/fonts/Aptos-Bold.ttf', import.meta.url).href),
    fetchTtf(new URL('../assets/fonts/JetBrainsMono-Regular.ttf', import.meta.url).href),
    fetchTtf(new URL('../assets/fonts/JetBrainsMono-Bold.ttf', import.meta.url).href),
    fetchTtf(new URL('../assets/fonts/Consolas-Regular.ttf', import.meta.url).href),
  ])
  await registerFamily(doc, TEXT_FONT, text, textBold)
  await registerFamily(doc, MONO_FONT, mono, monoBold)
  await registerFamily(doc, EYEBROW_FONT, eyeBrow, null)
  // A face the repo lacks never blocks a download, but the label strips
  // should never drop back to a built-in Courier: they fall to the Aptos
  // text face first, and only to a built-in when even that TTF is gone.
  const monoFace = mono !== null ? MONO_FONT : text !== null ? TEXT_FONT : 'helvetica'
  const faces: Faces = {
    font: text !== null ? TEXT_FONT : 'helvetica',
    mono: monoFace,
    eyebrow: eyeBrow !== null ? EYEBROW_FONT : monoFace,
    eyebrowTrackMm: eyeBrow !== null ? EYEBROW_TRACK_MM : EYEBROW_TRACK_FALLBACK_MM,
  }
  const flow: Flow = { doc, faces, y: MARGIN_MM }

  // Title block, exactly the design's opening paragraphs.
  paragraph(flow, 'Annual Performance Review', {
    size: 36,
    bold: true,
    lineHeightFactor: SINGLE_LH,
    before: 240,
    after: 160,
  })
  paragraph(flow, 'Employee Self-Evaluation', {
    size: 16,
    bold: true,
    color: ACCENT,
    after: 160,
  })
  flow.y += BLANK_BODY_GAP // the design's blank Body paragraph

  identityTable(flow, review.employee)

  // Page 2 opens on Q1 by design.
  doc.addPage()
  flow.y = MARGIN_MM

  for (const [index, question] of review.questions.entries()) {
    paragraph(flow, `${question.label}. ${question.question}`, {
      size: 12,
      bold: true,
      color: TEAL_DARK,
      lineHeightFactor: SINGLE_LH,
      before: index === 0 ? 100 : 140,
      after: index === 0 ? 100 : 150,
    })
    paragraph(flow, question.employeeResponse, { size: 12, justify: true, before: 140, after: 150 })
    if (question.managerComment !== null && question.managerComment.trim() !== '') {
      paragraph(flow, 'Manager comment', {
        size: 12,
        bold: true,
        color: TEAL_DARK,
        before: 240,
        after: 0,
      })
      paragraph(flow, question.managerComment, { size: 12, justify: true, before: 0, after: 240 })
    }
  }

  // Both 16pt headings lead with the design's own line break, so each opens
  // on a slot of blank air; the trailing sections ride the same tightened
  // rhythm as the question blocks above.
  paragraph(flow, ['', 'Overall self-rating'], {
    size: 16, bold: true, color: TEAL_DARK, before: 200, after: 120,
  })
  const rating = RATING_SCALE_REFERENCE.find((entry) => entry.value === review.overallRating)
  if (review.overallRating === null || rating === undefined) {
    paragraph(flow, 'Not given.', { size: 12, lineHeightFactor: SINGLE_LH, before: 140, after: 200 })
  } else {
    setFace(flow, true, true, 12, INK)
    const digit = `${review.overallRating}`
    const baseline = flow.y + tw(140) + pt(12) * 0.75
    flow.doc.text(digit, MARGIN_MM, baseline)
    flow.doc.setFont(faces.font, 'bold')
    flow.doc.setFontSize(12)
    flow.doc.text(`  —  ${rating.name}`, MARGIN_MM + flow.doc.getTextWidth(digit), baseline)
    flow.y += tw(110) + pt(12) + tw(160)
  }
  paragraph(flow, ['', 'Overall comments'], {
    size: 16, bold: true, color: TEAL_DARK, before: 200, after: 120,
  })
  paragraph(flow, review.overallSummary, { size: 12, justify: true, before: 120, after: 200 })

  const filled = review.commitments.filter((one) => one.commitment.trim() !== '')
  if (filled.length > 0) {
    paragraph(flow, ['', 'Forward commitments for 2027'], {
      size: 16, bold: true, color: TEAL_DARK, before: 200, after: 120,
    })
    for (const [index, commitment] of filled.entries()) {
      paragraph(flow, `Commitment ${index + 1}`, {
        size: 14,
        bold: true,
        color: TEAL_DARK,
        before: 140,
        after: 100,
      })
      paragraph(flow, commitment.commitment, { size: 12, justify: true, before: 100, after: 140 })
      if (commitment.support.trim() !== '') {
        paragraph(flow, `Support required: ${commitment.support}`, {
          size: 12,
          justify: true,
          before: 100,
          after: 140,
        })
      }
      flow.y += tw(160)
    }
  }

  const total = doc.getNumberOfPages()
  const lockup = await emidsLockupPng()
  for (let page = 1; page <= total; page += 1) {
    drawPageChrome(doc, faces, lockup, page, total)
  }
  return doc
}

export async function downloadSelfEvaluationPdf(
  draft: SelfEvaluationDraft,
  fileNameBase: string,
): Promise<void> {
  const doc = await renderReviewPdf(documentFromDraft(draft))
  doc.save(`${fileNameBase}_${draft.employee.name}_${draft.employee.employeeId}.pdf`)
}

/** The admin review PDF, as a Blob: the single format both the profile card's
    individual download and the bulk ZIP stream through. */
export async function selfEvaluationPdfBlob(wire: SelfEvaluationWire): Promise<Blob> {
  const doc = await renderReviewPdf(reviewDocument(wire))
  return doc.output('blob') as Blob
}
