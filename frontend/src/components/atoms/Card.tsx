import type { HTMLAttributes, ReactNode } from 'react'

export interface CardProps extends HTMLAttributes<HTMLElement> {
  caption?: string
  captionAccent?: boolean
  /** A control aligned right of the caption — the card's one header action. */
  action?: ReactNode
  children: ReactNode
}

export function Card({ caption, captionAccent = false, action, className, children, ...rest }: CardProps) {
  const classes = ['card', 'card--padded', 'brand-frame', className ?? ''].filter(Boolean).join(' ')
  const captionNode = caption ? (
    <h2 className={captionAccent ? 'card__caption card__caption--accent' : 'card__caption'}>{caption}</h2>
  ) : null
  return (
    <section className={classes} {...rest}>
      {action && captionNode ? (
        <div className="card__head">
          {captionNode}
          {action}
        </div>
      ) : (
        captionNode
      )}
      {children}
    </section>
  )
}
