import { useEffect, useState } from 'react'
import type { FeedbackMessage } from '../../components/feedback/FeedbackToast'
import { Icon } from '../../components/icons/Icon'
import { calculateMonthlyCardCommitmentCents, type CardInstallment, type LedgerEntry } from '../transactions/domain/index.ts'
import { LocalStorageTransactionRepository } from '../transactions/application/TransactionRepository.ts'
import { CalendarCard } from './components/CalendarCard'
import { SummaryCard } from './components/SummaryCard'
import { demoData } from './data/demoData'
import { getDemoSchedule, getMonthLabel, getShortMonthLabel } from './utils/calendar'
import './dashboard.css'

const summaryCards = [
  { title: 'Despesas fixas', amount: demoData.fixedExpenses, detail: '8 compromissos no mês', icon: '⌂', accent: 'accent-lilac' },
  { title: 'Compromisso dos cartões', amount: demoData.cardCommitment, detail: 'Faturas previstas', icon: '▤', accent: 'accent-sky' },
  { title: 'Valores a receber', amount: demoData.receivables, detail: '3 entradas previstas', icon: '↙', accent: 'accent-mint' },
  { title: 'Contas de terceiros', amount: demoData.thirdParty, detail: '2 pessoas vinculadas', icon: '◎', accent: 'accent-peach' },
]

export function DashboardPage({ onFeedback }: { onFeedback: (feedback: FeedbackMessage) => void }) {
  const [registeredCardCommitment, setRegisteredCardCommitment] = useState<{ amount: string; detail: string } | null>(null)
  const today = new Date()
  const dateLabel = new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(today)
  const dateTime = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-')
  const monthLabel = getMonthLabel(today)
  const shortMonthLabel = getShortMonthLabel(today)
  const { upcoming, calendar } = getDemoSchedule(today)

  useEffect(() => {
    let current = true
    const loadCardCommitment = async () => {
      try {
        const asOf = new Date()
        const repository = new LocalStorageTransactionRepository(window.localStorage)
        const [cards, statements, payments, records, ledger] = await Promise.all([
          repository.listCreditCards(), repository.listCardStatements(), repository.listCardPayments(),
          repository.list(), repository.listLedgerEntries(),
        ])
        if (!current || cards.length === 0) return
        const installments = records.flatMap((record) => record.origin === 'card' && record.entry.kind === 'expense'
          ? [record.entry as CardInstallment] : [])
        const expenses = ledger.filter((entry): entry is Extract<LedgerEntry, { kind: 'expense' }> =>
          entry.kind === 'expense' && entry.source?.kind !== 'card_installment',
        )
        const amount = calculateMonthlyCardCommitmentCents(
          { year: asOf.getFullYear(), month: asOf.getMonth() + 1 }, statements, installments, payments, expenses,
        )
        const formatter = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
        setRegisteredCardCommitment({
          amount: formatter.format(amount / 100),
          detail: statements.some((statement) => statement.billingMonth.year === asOf.getFullYear() &&
            statement.billingMonth.month === asOf.getMonth() + 1)
            ? 'Compromisso cadastrado neste navegador'
            : 'Nenhuma fatura nesta competência',
        })
      } catch {
        // Preserve the clearly marked demonstration value when local data cannot be read.
      }
    }
    void loadCardCommitment()
    return () => { current = false }
  }, [])

  const showDevelopmentNotice = (title: string, message: string) => {
    onFeedback({ title, message })
  }

  return (
    <div className="dashboard-page">
      <div className="page-heading">
        <div>
          <time className="eyebrow" dateTime={dateTime}>{dateLabel}</time>
          <h1>Bom dia, <span>vamos organizar?</span></h1>
          <p>Acompanhe sua vida financeira em um só lugar.</p>
        </div>
        <a className="primary-button" href="#/transactions">
          <Icon name="plus" />Novo lançamento
        </a>
      </div>

      <div className="demo-banner">
        <span className="demo-dot" aria-hidden="true" />
        <span>Modo demonstração</span>
        <span className="demo-separator" aria-hidden="true">·</span>
        <span>{registeredCardCommitment
          ? 'Os resumos são ilustrativos; o compromisso dos cartões usa dados cadastrados neste navegador.'
          : 'Todos os valores são fictícios e servem apenas para visualização.'}</span>
      </div>

      <section className="forecast-card" aria-labelledby="forecast-heading">
        <div className="forecast-content">
          <div className="forecast-label"><span className="forecast-icon"><Icon name="calendar" /></span>PREVISÃO DO MÊS</div>
          <h2 id="forecast-heading">Despesas previstas em {new Intl.DateTimeFormat('pt-BR', { month: 'long' }).format(today)}</h2>
          <p>Uma visão do que está planejado para este mês.</p>
          <div className="forecast-amount">{demoData.forecast}<span>BRL</span></div>
          <div className="forecast-foot">
            <span className="trend-chip"><Icon name="trend" /> 8,2%</span>
            <span>em relação ao mês anterior</span>
            <span className="forecast-demo">Valor ilustrativo</span>
          </div>
        </div>
        <div className="forecast-visual" aria-hidden="true">
          <div className="orbit orbit-one" /><div className="orbit orbit-two" />
          <div className="forecast-center"><span>{shortMonthLabel}</span><strong>{today.getDate()}</strong><small>HOJE</small></div>
          <span className="visual-dot dot-one" /><span className="visual-dot dot-two" /><span className="visual-dot dot-three" />
        </div>
      </section>

      <div className="section-heading">
        <div><h2>Seu panorama</h2><p>Resumo organizado por categoria</p></div>
        <span className="period-pill">{monthLabel}</span>
      </div>
      <section className="summary-grid" aria-label="Resumo financeiro de demonstração">
        {summaryCards.map((sourceCard) => {
          const isCardsSummary = sourceCard.title.toLocaleLowerCase('pt-BR').includes('cart')
          const card = isCardsSummary && registeredCardCommitment
            ? { ...sourceCard, amount: registeredCardCommitment.amount, detail: registeredCardCommitment.detail }
            : sourceCard
          return (
          <SummaryCard
            key={card.title}
            title={card.title}
            amount={card.amount}
            detail={card.detail}
            icon={<span className="category-glyph">{card.icon}</span>}
            accent={card.accent}
            footnote={isCardsSummary && registeredCardCommitment ? 'Dados locais cadastrados' : 'Valor ilustrativo'}
            onAction={(title) => isCardsSummary ? (window.location.hash = '#/cards') : showDevelopmentNotice(
              'Opções em desenvolvimento',
              `As opções de ${title.toLocaleLowerCase('pt-BR')} ainda não estão disponíveis.`,
            )}
          />
          )
        })}
      </section>

      <section className="lower-grid">
        <CalendarCard date={today} events={calendar} />
        <div className="right-stack">
          <section className="availability-card">
            <div className="availability-top">
              <span className="availability-icon"><Icon name="wallet" /></span>
              <span className="availability-label">DISPONIBILIDADE PARA GASTAR</span>
              <button
                className="quiet-action"
                type="button"
                aria-label="Mais opções de disponibilidade para gastar"
                onClick={() => showDevelopmentNotice(
                  'Opções em desenvolvimento',
                  'As opções de disponibilidade ainda não estão disponíveis.',
                )}
              >
                <Icon name="dots" />
              </button>
            </div>
            <strong>{demoData.available}</strong>
            <p>Estimativa após compromissos previstos</p>
            <div className="availability-meter" aria-hidden="true"><span /></div>
            <div className="availability-bottom"><span>Disponível na demonstração</span><span>Valor ilustrativo</span></div>
          </section>

          <section className="panel upcoming-panel">
            <div className="panel-header">
              <div><h2>Próximos compromissos</h2><p>{monthLabel}</p></div>
              <a className="text-link" href="#/transactions">Ver lançamentos <Icon name="chevron" /></a>
            </div>
            <div className="upcoming-list">
              {upcoming.length ? upcoming.map((item) => (
                <div className="upcoming-row" key={item.name}>
                  <div className="date-badge"><strong>{item.day}</strong><span>{item.weekday}</span></div>
                  <div className="upcoming-name"><strong>{item.name}</strong><span>{item.category}</span></div>
                  <strong className="upcoming-amount">{item.amount}</strong>
                </div>
              )) : <p className="empty-upcoming">Nenhum compromisso restante neste mês.</p>}
            </div>
          </section>
        </div>
      </section>

      <section className="whatsapp-banner" aria-labelledby="whatsapp-heading">
        <div className="whatsapp-emblem" aria-hidden="true"><span>✳</span></div>
        <div className="whatsapp-copy">
          <span className="whatsapp-eyebrow">UM JEITO MAIS SIMPLES DE REGISTRAR</span>
          <h2 id="whatsapp-heading">Anote pelo WhatsApp</h2>
          <p>A integração ainda não está disponível. Nenhuma mensagem será enviada.</p>
        </div>
        <button
          className="whatsapp-button"
          type="button"
          onClick={() => showDevelopmentNotice(
            'WhatsApp ainda não disponível',
            'A integração com WhatsApp Business ainda não foi conectada. Nenhuma mensagem será enviada.',
          )}
        >
          <span aria-hidden="true">◉</span>Sobre a integração<Icon name="chevron" />
        </button>
        <span className="whatsapp-demo">Integração indisponível nesta demonstração</span>
      </section>

      <footer className="page-footer"><span>Meu Financeiro <span>·</span> Visão clara, escolhas leves.</span><span>Interface de demonstração</span></footer>
    </div>
  )
}
