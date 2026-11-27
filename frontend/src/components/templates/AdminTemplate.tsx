import type { ReactNode } from 'react'

export interface AdminTemplateProps {
  eyebrow: string
  title: string
  lead: string
  /** Page-wide controls, set top-right on the lead's row. */
  actions?: ReactNode
  children: ReactNode
}

export function AdminTemplate({ eyebrow, title, lead, actions, children }: AdminTemplateProps) {
  return (
    <div className="page">
      <div className="page-head">
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <div className="page-head__lead-row">
          <p>{lead}</p>
          {actions !== undefined ? <div className="page-head__actions">{actions}</div> : null}
        </div>
      </div>
      <div className="page-stack">{children}</div>
    </div>
  )
}
