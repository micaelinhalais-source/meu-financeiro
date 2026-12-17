import { demoCommitmentTemplates } from '../data/demoData'

export type CalendarEvent = { day: number; kind: 'income' | 'expense' }
export type DemoCommitment = (typeof demoCommitmentTemplates)[number] & {
  day: string
  weekday: string
}

export function getMonthLabel(date: Date) {
  return new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(date)
}

export function getShortMonthLabel(date: Date) {
  return new Intl.DateTimeFormat('pt-BR', { month: 'short' })
    .format(date)
    .replace('.', '')
    .toUpperCase()
}

export function getMonthCalendar(date: Date) {
  const year = date.getFullYear()
  const month = date.getMonth()
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const firstWeekday = new Date(year, month, 1).getDay()
  const dates: (number | null)[] = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ]

  return { dates, daysInMonth }
}

export function getDemoSchedule(date: Date) {
  const { daysInMonth } = getMonthCalendar(date)
  const daysRemaining = daysInMonth - date.getDate()
  const dueDays = [1, 3, 5]
    .filter((offset) => offset <= daysRemaining)
    .map((offset) => date.getDate() + offset)

  const upcoming: DemoCommitment[] = dueDays.map((day, index) => ({
    ...demoCommitmentTemplates[index],
    day: String(day).padStart(2, '0'),
    weekday: new Intl.DateTimeFormat('pt-BR', { weekday: 'short' })
      .format(new Date(date.getFullYear(), date.getMonth(), day))
      .replace('.', '')
      .toUpperCase(),
  }))

  const regularEvents = ([
    { day: 2, kind: 'income' },
    { day: 5, kind: 'expense' },
    { day: 8, kind: 'expense' },
    { day: 10, kind: 'income' },
    { day: 12, kind: 'expense' },
    { day: 24, kind: 'income' },
    { day: 27, kind: 'expense' },
  ] satisfies CalendarEvent[]).filter((event) => event.day <= daysInMonth)

  const upcomingEvents: CalendarEvent[] = upcoming.map((item) => ({
    day: Number(item.day),
    kind: 'expense',
  }))

  return { upcoming, calendar: [...regularEvents, ...upcomingEvents] }
}
