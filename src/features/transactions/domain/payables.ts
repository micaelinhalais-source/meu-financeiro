import { cents, positiveCents, sumCents, type MoneyCents } from './money.ts'
import type { ExpenseEntry, PayablePaymentEntry } from './types.ts'

export interface PayableBalance {
  amountCents: MoneyCents
  paidCents: MoneyCents
  outstandingCents: MoneyCents
}

/** Validates actual payments and derives the remaining balance for one canonical expense. */
export function calculatePayableBalance(
  expense: ExpenseEntry,
  occurrenceId: string,
  payments: readonly PayablePaymentEntry[],
): PayableBalance {
  if (expense.source?.kind !== 'recurring_occurrence' || expense.source.id !== occurrenceId) {
    throw new RangeError('The payable expense must reference the supplied recurring occurrence.')
  }
  positiveCents(expense.amountCents)
  const ids = new Set<string>()
  const relevant = payments.filter((payment) => payment.occurrenceId === occurrenceId)
  for (const payment of relevant) {
    if (!payment.id.trim()) throw new TypeError('Payable payment IDs are required.')
    if (ids.has(payment.id)) throw new RangeError('Payable payment IDs must be unique.')
    ids.add(payment.id)
    if (payment.kind !== 'transfer' || payment.purpose !== 'payable_settlement' || payment.userId !== expense.userId) {
      throw new RangeError('Payable settlements must be transfer movements for the expense owner.')
    }
    if (!['cash', 'pix', 'transfer'].includes(payment.paymentMethod) || payment.status !== 'paid') {
      throw new RangeError('Only actual cash, PIX, and transfer payments can settle a payable balance.')
    }
    positiveCents(payment.amountCents)
  }
  const paidCents = sumCents(relevant.filter((payment) => payment.status === 'paid').map((payment) => payment.amountCents))
  if (paidCents > expense.amountCents) throw new RangeError('Payable payments cannot exceed the original expense amount.')
  if (expense.status === 'paid' && paidCents !== expense.amountCents) {
    throw new RangeError('A paid payable expense must be fully settled.')
  }
  if (expense.status === 'cancelled' && paidCents > 0) throw new RangeError('A payable with paid settlements cannot be cancelled.')
  return {
    amountCents: expense.amountCents,
    paidCents,
    outstandingCents: cents(expense.amountCents - paidCents),
  }
}
