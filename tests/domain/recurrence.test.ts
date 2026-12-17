import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  cents,
  createRecurringOccurrence,
  generateRecurringOccurrences,
  getOccurrenceDisplayStatus,
  updateOccurrenceAmount,
  validateRecurringExpense,
  type RecurringExpense,
} from '../../src/features/transactions/domain/index.ts'

const shares = [
  { owner: { kind: 'self' } as const, weight: 3 },
  { owner: { kind: 'third_party', personId: 'person-demo' } as const, weight: 2 },
]

function recurring(overrides: Partial<RecurringExpense> = {}): RecurringExpense {
  return {
    id: 'rent-demo', userId: 'user-demo', description: 'Aluguel de demonstração', categoryId: 'housing',
    amountMode: 'fixed', expectedAmountCents: cents(10_000), frequency: 'monthly', nextDueOn: '2024-01-31',
    responsibilityShares: shares, active: true, ...overrides,
  }
}

test('generates monthly dates from the original anchor without month-end drift', () => {
  const expense = recurring()
  const occurrences = generateRecurringOccurrences(expense, '2024-03-31')
  assert.deepEqual(occurrences.map((item) => item.scheduledOn), ['2024-01-31', '2024-02-29', '2024-03-31'])
  assert.ok(occurrences.every((item) => item.amountCents === cents(10_000)))
  assert.ok(occurrences.every((item) => item.allocations?.reduce((sum, item) => sum + item.amountCents, 0) === 10_000))
})

test('generation is idempotent by scheduled date and preserves an edited due date', () => {
  const expense = recurring()
  const first = generateRecurringOccurrences(expense, '2024-02-29')
  const edited = { ...first[1], dueOn: '2024-03-02' }
  assert.deepEqual(generateRecurringOccurrences(expense, '2024-02-29', [first[0], edited]), [])
  assert.equal(edited.dueOn, '2024-03-02')
})

test('variable occurrence can remain unpriced until actual cents are entered and rateied exactly', () => {
  const expense = recurring({ amountMode: 'variable', expectedAmountCents: undefined })
  const occurrence = createRecurringOccurrence(expense, '2024-02-29')
  assert.equal(occurrence.amountCents, undefined)
  assert.equal(occurrence.allocations, undefined)
  const priced = updateOccurrenceAmount(occurrence, cents(101), shares)
  assert.equal(priced.allocations?.reduce((sum, item) => sum + item.amountCents, 0), 101)
  assert.deepEqual(priced.allocations?.map((item) => item.amountCents), [61, 40])
})

test('derives overdue status without mutating the persisted occurrence state', () => {
  const occurrence = createRecurringOccurrence(recurring(), '2024-01-31')
  assert.equal(getOccurrenceDisplayStatus(occurrence, '2024-02-01'), 'overdue')
  assert.equal(occurrence.status, 'forecast')
  assert.equal(getOccurrenceDisplayStatus({ ...occurrence, status: 'paid' }, '2024-02-01'), 'paid')
  assert.equal(getOccurrenceDisplayStatus({ ...occurrence, status: 'cancelled' }, '2024-02-01'), 'cancelled')
})

test('validates fixed amounts, calendar dates, and responsibility shares', () => {
  assert.throws(() => validateRecurringExpense(recurring({ expectedAmountCents: undefined })), /requires an expected amount/)
  assert.throws(() => validateRecurringExpense(recurring({ nextDueOn: '2025-02-29' })), /valid calendar date/)
  assert.throws(() => validateRecurringExpense(recurring({ responsibilityShares: [] })), /At least one responsibility share/)
})

test('supports quarterly and yearly recurrence across year boundaries', () => {
  const quarterly = generateRecurringOccurrences(recurring({ nextDueOn: '2026-11-30', frequency: 'quarterly' }), '2027-05-30')
  assert.deepEqual(quarterly.map((item) => item.scheduledOn), ['2026-11-30', '2027-02-28', '2027-05-30'])
  const yearly = generateRecurringOccurrences(recurring({ nextDueOn: '2024-02-29', frequency: 'yearly' }), '2028-02-29')
  assert.deepEqual(yearly.map((item) => item.scheduledOn), ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29'])
})
