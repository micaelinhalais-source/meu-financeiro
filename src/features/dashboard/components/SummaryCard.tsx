import type { ReactNode } from 'react'
import { Icon } from '../../../components/icons/Icon'

type Props = {
  title: string
  amount: string
  detail: string
  icon: ReactNode
  accent: string
  footnote?: string
  onAction: (title: string) => void
}

export function SummaryCard({ title, amount, detail, icon, accent, footnote, onAction }: Props) {
  return (
    <article className={`summary-card ${accent}`}>
      <div className="summary-top"><span className="summary-icon" aria-hidden="true">{icon}</span><button className="quiet-action" type="button" aria-label={`Mais opções de ${title}`} onClick={() => onAction(title)}><Icon name="dots" /></button></div>
      <p className="summary-title">{title}</p>
      <strong className="summary-amount">{amount}</strong>
      <div className="summary-detail">{detail}</div>
      {footnote && <span className="summary-footnote">{footnote}</span>}
    </article>
  )
}
