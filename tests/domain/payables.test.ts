import assert from 'node:assert/strict'
import { test } from 'node:test'
import { calculatePayableBalance, cents, createExpenseEntry, type PayablePaymentEntry } from '../../src/features/transactions/domain/index.ts'

const expense = createExpenseEntry({
  id: 'canonical-payable-demo', userId: 'user-demo', description: 'Conta fictícia', amountCents: cents(10_000),
  currency: 'BRL', status: 'confirmed', occurredOn: '2026-04-10', dueOn: '2026-04-10', categoryId: 'utilities',
  source: { kind: 'recurring_occurrence', id: 'occurrence:utility-demo:2026-04-10' },
  allocations: [{ owner: { kind: 'self' }, amountCents: cents(10_000) }],
})

function payment(id: string, amount: number): PayablePaymentEntry {
  return {
    id, userId: 'user-demo', kind: 'transfer', purpose: 'payable_settlement',
    occurrenceId: 'occurrence:utility-demo:2026-04-10', paymentMethod: 'pix', description: 'Pagamento fictício',
    amountCents: cents(amount), currency: 'BRL', status: 'paid', occurredOn: '2026-04-10',
  }
}

test('derives a partial payable balance from actual payment movements', () => {
  const balance = calculatePayableBalance(expense, 'occurrence:utility-demo:2026-04-10', [payment('pay-1', 4_000)])
  assert.equal(balance.amountCents, cents(10_000))
  assert.equal(balance.paidCents, cents(4_000))
  assert.equal(balance.outstandingCents, cents(6_000))
})

test('validates full settlement and rejects duplicate IDs, wrong source, and overpayment', () => {
  const payments = [payment('pay-1', 4_000), payment('pay-2', 6_000)]
  assert.equal(calculatePayableBalance({ ...expense, status: 'paid' }, 'occurrence:utility-demo:2026-04-10', payments).outstandingCents, cents(0))
  assert.throws(() => calculatePayableBalance(expense, 'wrong-occurrence', payments), /must reference/)
  assert.throws(() => calculatePayableBalance(expense, 'occurrence:utility-demo:2026-04-10', [payment('same', 6_000), payment('same', 5_000)]), /IDs must be unique/)
  assert.throws(() => calculatePayableBalance(expense, 'occurrence:utility-demo:2026-04-10', [payment('too-much', 10_001)]), /cannot exceed/)
  assert.throws(() => calculatePayableBalance({ ...expense, status: 'paid' }, 'occurrence:utility-demo:2026-04-10', [payment('partial', 9_999)]), /must be fully settled/)
})
