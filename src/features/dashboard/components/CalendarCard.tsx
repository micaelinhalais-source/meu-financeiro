import { useState } from 'react'
import { Icon } from '../../../components/icons/Icon'
import { getMonthCalendar, getMonthLabel, type CalendarEvent } from '../utils/calendar'

const weekdays = [
  { label: 'D', full: 'Domingo' },
  { label: 'S', full: 'Segunda-feira' },
  { label: 'T', full: 'Terça-feira' },
  { label: 'Q', full: 'Quarta-feira' },
  { label: 'Q', full: 'Quinta-feira' },
  { label: 'S', full: 'Sexta-feira' },
  { label: 'S', full: 'Sábado' },
]

export function CalendarCard({ date, events }: { date: Date; events: CalendarEvent[] }) {
  const [viewedMonth, setViewedMonth] = useState(
    () => new Date(date.getFullYear(), date.getMonth(), 1),
  )
  const { dates } = getMonthCalendar(viewedMonth)
  const monthLabel = getMonthLabel(viewedMonth)
  const isCurrentMonth =
    viewedMonth.getFullYear() === date.getFullYear() &&
    viewedMonth.getMonth() === date.getMonth()
  const visibleEvents = isCurrentMonth ? events : []
  const eventMap = new Map(visibleEvents.map((event) => [event.day, event.kind]))

  const changeMonth = (amount: number) => {
    setViewedMonth((current) =>
      new Date(current.getFullYear(), current.getMonth() + amount, 1),
    )
  }

  return (
    <section className="panel calendar-panel" aria-labelledby="calendar-heading">
      <div className="panel-header">
        <div>
          <h2 id="calendar-heading">Calendário financeiro</h2>
          <p>Tenha seus próximos dias à vista</p>
        </div>
        <div className="calendar-controls" role="group" aria-label="Navegação do calendário">
          <button type="button" aria-label="Mês anterior" onClick={() => changeMonth(-1)}>
            <Icon name="chevron" className="calendar-previous" />
          </button>
          <span className="calendar-month-label" aria-live="polite">{monthLabel}</span>
          <button type="button" aria-label="Próximo mês" onClick={() => changeMonth(1)}>
            <Icon name="chevron" />
          </button>
          {!isCurrentMonth && (
            <button className="calendar-today" type="button" onClick={() => setViewedMonth(new Date(date.getFullYear(), date.getMonth(), 1))}>
              Este mês
            </button>
          )}
        </div>
      </div>
      <ul className="calendar-grid calendar-weekdays" aria-label="Dias da semana, de domingo a sábado">
        {weekdays.map((day) => <li key={day.full}><abbr aria-label={day.full} title={day.full}>{day.label}</abbr></li>)}
      </ul>
      <ol className="calendar-grid calendar-dates" aria-label={`Dias de ${monthLabel}`}>
        {dates.map((day, index) => {
          const kind = day ? eventMap.get(day) : undefined
          const isToday = isCurrentMonth && day === date.getDate()
          const accessibleDate = day
            ? new Intl.DateTimeFormat('pt-BR', {
                weekday: 'long',
                day: 'numeric',
                month: 'long',
                year: 'numeric',
              }).format(new Date(viewedMonth.getFullYear(), viewedMonth.getMonth(), day))
            : undefined
          const dateTime = day
            ? [
                viewedMonth.getFullYear(),
                String(viewedMonth.getMonth() + 1).padStart(2, '0'),
                String(day).padStart(2, '0'),
              ].join('-')
            : undefined

          return (
            <li
              key={`${day ?? 'blank'}-${index}`}
              className={`calendar-day${isToday ? ' today' : ''}${kind ? ` has-${kind}` : ''}`}
              aria-current={isToday ? 'date' : undefined}
              aria-hidden={day === null || undefined}
              title={accessibleDate}
            >
              {day && <time dateTime={dateTime} aria-label={accessibleDate}>{day}</time>}
              {kind && <i aria-hidden="true" />}
            </li>
          )
        })}
      </ol>
      {!isCurrentMonth && <p className="calendar-empty">Sem eventos de demonstração para este mês.</p>}
      <div className="calendar-legend"><span><i className="legend-expense" />Despesas</span><span><i className="legend-income" />Entradas</span><span className="demo-caption">Demonstração</span></div>
    </section>
  )
}
