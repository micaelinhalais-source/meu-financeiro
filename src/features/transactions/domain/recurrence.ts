import { addMonths, daysInMonth } from './installments.ts'
import { cents, positiveCents, sumCents, type MoneyCents } from './money.ts'
import { distributeResponsibility, validateResponsibilityAllocations } from './responsibility.ts'
import type {
  RecurrenceFrequency,
  RecurringExpense,
  RecurringExpenseChange,
  RecurringOccurrence,
  ResponsibilityAllocation,
  ResponsibilityShare,
} from './types.ts'

function assertDate(value: string, label: string): void {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new RangeError(`${label} must use the YYYY-MM-DD format.`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (day < 1 || day > daysInMonth({ year, month })) throw new RangeError(`${label} must be a valid calendar date.`)
}

function toDateParts(value: string) {
  assertDate(value, 'Recurrence date')
  return value.split('-').map(Number)
}

function formatDate(year: number, month: number, day: number) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function occurrenceDate(anchor: string, frequency: RecurrenceFrequency, index: number): string {
  const [year, month, day] = toDateParts(anchor)
  if (frequency === 'weekly') {
    const date = new Date(Date.UTC(year, month - 1, day + index * 7))
    return formatDate(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate())
  }
  const monthOffset = index * (frequency === 'quarterly' ? 3 : frequency === 'yearly' ? 12 : 1)
  const target = addMonths({ year, month }, monthOffset)
  return formatDate(target.year, target.month, Math.min(day, daysInMonth(target)))
}

export function validateRecurringExpense(expense: RecurringExpense): void {
  if (!expense.id.trim() || !expense.userId.trim() || !expense.description.trim() || !expense.categoryId.trim()) {
    throw new TypeError('Recurring expense ID, user, description, and category are required.')
  }
  assertDate(expense.nextDueOn, 'First due date')
  if (!['weekly', 'monthly', 'quarterly', 'yearly'].includes(expense.frequency)) {
    throw new RangeError('Recurring expense frequency is invalid.')
  }
  if (expense.amountMode !== 'fixed' && expense.amountMode !== 'variable') {
    throw new RangeError('Recurring expense amount mode is invalid.')
  }
  if (expense.amountMode === 'fixed' && expense.expectedAmountCents === undefined) {
    throw new RangeError('A fixed recurring expense requires an expected amount.')
  }
  if (expense.expectedAmountCents !== undefined) positiveCents(expense.expectedAmountCents)
  if (typeof expense.active !== 'boolean') throw new TypeError('Recurring expense active state must be boolean.')
  validateResponsibilityShares(expense.responsibilityShares)
  if (expense.changes !== undefined) {
    if (!Array.isArray(expense.changes)) throw new TypeError('Recurring expense changes must be a list.')
    let previousDate = ''
    for (const change of expense.changes) {
      assertDate(change.effectiveFrom, 'Change effective date')
      if (change.effectiveFrom < expense.nextDueOn || change.effectiveFrom <= previousDate) {
        throw new RangeError('Recurring expense changes must have unique, ascending effective dates after the start date.')
      }
      if (change.expectedAmountCents !== undefined) positiveCents(change.expectedAmountCents)
      if (change.dueDay !== undefined && (!Number.isSafeInteger(change.dueDay) || change.dueDay < 1 || change.dueDay > 31)) {
        throw new RangeError('Changed due day must be an integer from 1 to 31.')
      }
      if (change.expectedAmountCents === undefined && change.dueDay === undefined) {
        throw new RangeError('Each recurrence change must update an amount or due day.')
      }
      previousDate = change.effectiveFrom
    }
  }
}

export function getEffectiveRecurringExpenseChange(
  expense: RecurringExpense,
  scheduledOn: string,
): { expectedAmountCents?: MoneyCents; dueDay?: number } {
  assertDate(scheduledOn, 'Scheduled date')
  let expectedAmountCents = expense.expectedAmountCents
  let dueDay: number | undefined
  for (const change of expense.changes ?? []) {
    if (change.effectiveFrom > scheduledOn) break
    if (change.expectedAmountCents !== undefined) expectedAmountCents = change.expectedAmountCents
    if (change.dueDay !== undefined) dueDay = change.dueDay
  }
  return { expectedAmountCents, dueDay }
}

export function mergeRecurringExpenseChange(
  changes: readonly RecurringExpenseChange[] = [],
  incoming: RecurringExpenseChange,
): RecurringExpenseChange[] {
  const existing = changes.find((item) => item.effectiveFrom === incoming.effectiveFrom)
  const next = existing
    ? changes.map((item) => item.effectiveFrom === incoming.effectiveFrom ? { ...item, ...incoming } : item)
    : [...changes, incoming]
  return [...next].sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom))
}

export function validateResponsibilityShares(shares: readonly ResponsibilityShare[]): void {
  if (!Array.isArray(shares) || shares.length === 0) throw new RangeError('At least one responsibility share is required.')
  const owners = new Set<string>()
  for (const share of shares) {
    if (!Number.isSafeInteger(share.weight) || share.weight <= 0) throw new RangeError('Responsibility weights must be positive safe integers.')
    const key = share.owner.kind === 'self' ? 'self' : `third_party:${share.owner.personId}`
    if (share.owner.kind === 'third_party' && !share.owner.personId.trim()) throw new TypeError('Third-party responsibility requires a person ID.')
    if (owners.has(key)) throw new RangeError('Each responsibility owner may appear only once.')
    owners.add(key)
  }
}

export function createRecurringOccurrence(expense: RecurringExpense, dueOn: string): RecurringOccurrence {
  validateRecurringExpense(expense)
  assertDate(dueOn, 'Occurrence due date')
  if (dueOn < expense.nextDueOn) throw new RangeError('Occurrence date cannot precede its recurring expense start date.')
  const [year, month, scheduledDay] = dueOn.split('-').map(Number)
  const effective = getEffectiveRecurringExpenseChange(expense, dueOn)
  const effectiveDueOn = formatDate(year, month, Math.min(effective.dueDay ?? scheduledDay, daysInMonth({ year, month })))
  const amountCents = expense.amountMode === 'fixed' ? effective.expectedAmountCents : undefined
  const allocations = amountCents === undefined ? undefined : distributeResponsibility(amountCents, expense.responsibilityShares)
  return {
    id: `occurrence:${expense.id}:${dueOn}`,
    recurringExpenseId: expense.id,
    scheduledOn: dueOn,
    description: expense.description,
    categoryId: expense.categoryId,
    dueOn: effectiveDueOn,
    expectedAmountCents: effective.expectedAmountCents,
    amountCents,
    allocations,
    status: 'forecast',
  }
}

/** Generates occurrences through an inclusive date. Existing IDs/dates make retries idempotent. */
export function generateRecurringOccurrences(
  expense: RecurringExpense,
  throughOn: string,
  existing: readonly RecurringOccurrence[] = [],
): RecurringOccurrence[] {
  validateRecurringExpense(expense)
  assertDate(throughOn, 'Generation end date')
  if (!expense.active || throughOn < expense.nextDueOn) return []
  const related = existing.filter((item) => item.recurringExpenseId === expense.id)
  const existingIds = new Set(related.map((item) => item.id))
  const existingDates = new Set(related.map((item) => item.scheduledOn))
  const generated: RecurringOccurrence[] = []
  for (let index = 0; index < 100_000; index += 1) {
    let dueOn: string
    try { dueOn = occurrenceDate(expense.nextDueOn, expense.frequency, index) } catch (error) {
      if (error instanceof RangeError) return generated
      throw error
    }
    if (dueOn > throughOn) return generated
    const occurrence = createRecurringOccurrence(expense, dueOn)
    if (!existingIds.has(occurrence.id) && !existingDates.has(dueOn)) generated.push(occurrence)
  }
  throw new RangeError('Occurrence generation exceeded its safety limit.')
}

export function updateOccurrenceAmount(
  occurrence: RecurringOccurrence,
  amountCents: MoneyCents,
  shares: readonly ResponsibilityShare[],
): RecurringOccurrence {
  if (occurrence.status === 'paid' || occurrence.status === 'cancelled') {
    throw new RangeError('Paid or cancelled occurrences cannot be edited.')
  }
  positiveCents(amountCents)
  const allocations = distributeResponsibility(amountCents, shares)
  validateResponsibilityAllocations(amountCents, allocations)
  return { ...occurrence, amountCents: cents(amountCents), allocations }
}

export function updateOccurrenceAllocations(
  occurrence: RecurringOccurrence,
  allocations: ResponsibilityAllocation[],
): RecurringOccurrence {
  if (occurrence.status === 'paid' || occurrence.status === 'cancelled') {
    throw new RangeError('Paid or cancelled occurrences cannot be edited.')
  }
  if (occurrence.amountCents === undefined) throw new RangeError('Set the occurrence amount before assigning cent allocations.')
  validateResponsibilityAllocations(occurrence.amountCents, allocations)
  return { ...occurrence, allocations: allocations.map((allocation) => ({ ...allocation, owner: { ...allocation.owner } })) }
}

export function getOccurrenceDisplayStatus(
  occurrence: RecurringOccurrence,
  asOf: string,
): RecurringOccurrence['status'] | 'overdue' {
  assertDate(asOf, 'Status date')
  if (occurrence.status === 'paid' || occurrence.status === 'cancelled') return occurrence.status
  return occurrence.dueOn < asOf ? 'overdue' : occurrence.status
}

export function sumOccurrenceAllocations(allocations: readonly ResponsibilityAllocation[]): MoneyCents {
  return sumCents(allocations.map((allocation) => allocation.amountCents))
}
