import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildCardStatements,
  calculateCardStatementBalance,
  calculateCardStatementResponsibility,
  calculateMonthlyCardCommitmentCents,
  calculateReceivableBalance,
  cents,
  classifyExpensesByResponsibility,
  createExpenseEntry,
  createPurchaseReceivables,
  getCurrentCardStatementId,
  createExpenseReversal,
  createInstallmentSchedule,
  distributeInstallmentAmounts,
  distributeResponsibility,
  summarizeLedgerByStatus,
  validateResponsibilityAllocations,
  validateCreditCard,
} from '../../src/features/transactions/domain/index.ts'
import type {
  CardPurchase,
  CardStatement,
  CardStatementPayment,
  CreditCard,
  ExpenseEntry,
  Receivable,
  ReceivableCollectionEntry,
  ReceivableSettlement,
  ResponsibilityAllocation,
} from '../../src/features/transactions/domain/index.ts'

const selfOwner = { kind: 'self' } as const
const familyOwner = { kind: 'third_party', personId: 'person-family-demo' } as const

function makeCard(overrides: Partial<CreditCard> = {}): CreditCard {
  return {
    id: 'card-demo-1', userId: 'user-demo', kind: 'credit_card', name: 'Cartão de demonstração',
    closingDay: 15, dueDay: 20, currency: 'BRL', ...overrides,
  }
}

function makePurchase(
  amountCents = 30_000,
  installmentCount = 3,
  allocations: ResponsibilityAllocation[] = [{ owner: selfOwner, amountCents: cents(amountCents) }],
  status: CardPurchase['status'] = 'confirmed',
): CardPurchase {
  return {
    id: 'purchase-demo-1',
    userId: 'user-demo',
    cardId: 'card-demo-1',
    currency: 'BRL',
    description: 'Compra de demonstração',
    categoryId: 'category-demo',
    purchasedOn: '2026-12-14',
    amountCents: cents(amountCents),
    installmentCount,
    allocations,
    status,
  }
}

function makeExpense(
  id: string,
  amountCents: number,
  allocations: ResponsibilityAllocation[],
  status: ExpenseEntry['status'] = 'paid',
): ExpenseEntry {
  return createExpenseEntry({
    id,
    userId: 'user-demo',
    description: 'Despesa de demonstração',
    amountCents: cents(amountCents),
    currency: 'BRL',
    status,
    occurredOn: '2026-12-14',
    categoryId: 'category-demo',
    allocations,
  })
}

test('distributes R$ 300,00 into three R$ 100,00 installments', () => {
  const purchase = makePurchase()
  const installments = createInstallmentSchedule(purchase, makeCard())

  assert.deepEqual(installments.map((item) => item.amountCents), [10_000, 10_000, 10_000])
  assert.deepEqual(installments.map((item) => item.dueOn), [
    '2026-12-20',
    '2027-01-20',
    '2027-02-20',
  ])
  assert.equal(installments.reduce((sum, item) => sum + item.amountCents, 0), purchase.amountCents)
  assert.ok(installments.every((item) => item.kind === 'expense' && item.status === 'confirmed'))
})

test('allocates a shared R$ 100,00 purchase as R$ 60,00 own and R$ 40,00 receivable', () => {
  const allocations = distributeResponsibility(cents(10_000), [
    { owner: selfOwner, weight: 60 },
    { owner: familyOwner, weight: 40 },
  ])
  const summary = classifyExpensesByResponsibility([{ amountCents: cents(10_000), allocations }])
  const installments = createInstallmentSchedule(makePurchase(10_000, 3, allocations), makeCard())

  assert.deepEqual(allocations.map((allocation) => allocation.amountCents), [6_000, 4_000])
  assert.equal(summary.personalCents, cents(0))
  assert.equal(summary.sharedGrossCents, cents(10_000))
  assert.equal(summary.ownShareCents, cents(6_000))
  assert.equal(summary.thirdPartyShareCents, cents(4_000))
  assert.deepEqual(installments.map((item) => item.amountCents), [3_334, 3_333, 3_333])
  assert.equal(installments.reduce((sum, item) => sum + item.allocations.find((allocation) => allocation.owner.kind === 'self')!.amountCents, 0), 6_000)
  assert.equal(installments.reduce((sum, item) => sum + item.allocations.find((allocation) => allocation.owner.kind === 'third_party')!.amountCents, 0), 4_000)
})

test('distributes fractional-cent shares deterministically and keeps exact totals', () => {
  const allocations = distributeResponsibility(cents(10_001), [
    { owner: selfOwner, weight: 1 },
    { owner: familyOwner, weight: 1 },
    { owner: { kind: 'third_party', personId: 'person-roommate-demo' }, weight: 1 },
  ])
  const installments = distributeInstallmentAmounts(cents(10_001), 3)

  assert.deepEqual(allocations.map((allocation) => allocation.amountCents), [3_334, 3_334, 3_333])
  assert.equal(allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0), 10_001)
  assert.deepEqual(installments, [3_334, 3_334, 3_333])
  assert.equal(installments.reduce((sum, amount) => sum + amount, 0), 10_001)
  assert.throws(() => validateResponsibilityAllocations(cents(10_001), [
    { owner: selfOwner, amountCents: cents(5_000) },
    { owner: familyOwner, amountCents: cents(5_000) },
  ]), /add up exactly/)
})

test('reduces receivable balance for partial and then full reimbursements', () => {
  const receivable: Receivable = {
    id: 'receivable-demo-1',
    userId: 'user-demo',
    personId: 'person-family-demo',
    sourceEntryId: 'expense-demo-1',
    amountCents: cents(20_000),
    status: 'confirmed',
  }
  const source = makeExpense('expense-demo-1', 20_000, [{ owner: familyOwner, amountCents: cents(20_000) }])
  const partial: ReceivableSettlement = {
    id: 'settlement-demo-1', userId: receivable.userId, kind: 'receivable_collection', description: 'Recebimento de demonstração', currency: 'BRL',
    receivableId: receivable.id, amountCents: cents(7_500), status: 'paid', occurredOn: '2026-12-20', accountId: 'checking-demo',
  }
  const remaining: ReceivableSettlement = {
    ...partial, id: 'settlement-demo-2', amountCents: cents(12_500), occurredOn: '2026-12-28',
  }

  assert.deepEqual(calculateReceivableBalance(receivable, source, [receivable], [partial]), {
    amountCents: cents(20_000), receivedCents: cents(7_500), expectedCents: cents(0), outstandingCents: cents(12_500), cancelledCents: cents(0),
  })
  const paid = { ...receivable, status: 'paid' as const }
  assert.equal(calculateReceivableBalance(paid, source, [paid], [partial, remaining]).outstandingCents, cents(0))
})

test('a R$ 210,00 third-party expense with R$ 200,00 reimbursement keeps R$ 10,00 as own share', () => {
  const allocations: ResponsibilityAllocation[] = [
    { owner: selfOwner, amountCents: cents(1_000) },
    { owner: familyOwner, amountCents: cents(20_000) },
  ]
  const expense = makeExpense('expense-demo-210', 21_000, allocations)
  const receivable: Receivable = {
    id: 'receivable-demo-200', userId: 'user-demo', personId: familyOwner.personId,
    sourceEntryId: expense.id, amountCents: cents(20_000), status: 'confirmed',
  }

  const summary = classifyExpensesByResponsibility([expense])
  const balance = calculateReceivableBalance(receivable, expense, [receivable], [])
  assert.equal(summary.sharedGrossCents, cents(21_000))
  assert.equal(summary.ownShareCents, cents(1_000))
  assert.equal(summary.thirdPartyShareCents, cents(20_000))
  assert.equal(balance.outstandingCents, cents(20_000))
})

test('paying a card statement settles the obligation without adding an expense', () => {
  const installments = createInstallmentSchedule(makePurchase(), makeCard())
  const firstInstallment = { ...installments[0], status: 'confirmed' as const }
  const statement: CardStatement = {
    id: 'statement-demo-dec-2026', cardId: 'card-demo-1', billingMonth: { year: 2026, month: 12 },
    closingOn: '2026-12-15', dueOn: '2026-12-20', installmentIds: [firstInstallment.id],
    additionalExpenseEntryIds: [], status: 'closed',
  }
  const payment: CardStatementPayment = {
    id: 'card-payment-demo-1', userId: 'user-demo', kind: 'transfer', purpose: 'card_statement_payment',
    description: 'Quitação de fatura de demonstração', amountCents: cents(10_000), currency: 'BRL',
    status: 'paid', occurredOn: '2026-12-20', fromAccountId: 'checking-demo-1',
    cardId: statement.cardId, statementId: statement.id,
  }
  const entriesBeforePayment = [firstInstallment, ...installments.slice(1)]
  const entriesAfterPayment = [...entriesBeforePayment, payment]
  const before = summarizeLedgerByStatus(entriesBeforePayment)
  const after = summarizeLedgerByStatus(entriesAfterPayment)

  assert.equal(calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], installments, []), cents(10_000))
  assert.equal(calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], installments, [payment]), cents(0))
  assert.deepEqual(after.expenses, before.expenses)
  assert.equal(after.transfers.paid, cents(10_000))
  assert.equal(after.income.paid, cents(0))
})

test('groups purchases into stable card statements and derives cycle status by the current date', () => {
  const card = makeCard()
  const purchase = makePurchase(30_000, 3)
  const installments = createInstallmentSchedule(purchase, card)
  const statements = buildCardStatements(card, installments, '2026-12-14')

  assert.deepEqual(statements.map((statement) => statement.billingMonth), [
    { year: 2026, month: 12 }, { year: 2027, month: 1 }, { year: 2027, month: 2 },
  ])
  assert.deepEqual(statements.map((statement) => statement.installmentIds), [
    [installments[0].id], [installments[1].id], [installments[2].id],
  ])
  assert.deepEqual(statements.map((statement) => statement.status), ['open', 'forecast', 'forecast'])
  assert.deepEqual(statements.map((statement) => statement.id), [
    'statement:card-demo-1:2026-12', 'statement:card-demo-1:2027-01', 'statement:card-demo-1:2027-02',
  ])
  assert.equal(buildCardStatements(card, installments, '2026-12-16')[0].status, 'closed')
  assert.equal(buildCardStatements(card, installments, '2026-12-14', statements)[0].id, statements[0].id)
  assert.equal(getCurrentCardStatementId(card, '2026-12-15'), 'statement:card-demo-1:2026-12')
  assert.equal(getCurrentCardStatementId(card, '2026-12-16'), 'statement:card-demo-1:2027-01')
})

test('combines multiple purchases in one invoice and keeps each future competence separate', () => {
  const card = makeCard()
  const firstPurchase = { ...makePurchase(30_000, 3), id: 'purchase-combine-a' }
  const secondPurchase = { ...makePurchase(6_000, 1), id: 'purchase-combine-b' }
  const installments = [
    ...createInstallmentSchedule(firstPurchase, card),
    ...createInstallmentSchedule(secondPurchase, card),
  ]
  const statements = buildCardStatements(card, installments, '2026-12-14')

  assert.equal(statements[0].installmentIds.length, 2)
  assert.equal(calculateMonthlyCardCommitmentCents({ year: 2026, month: 12 }, statements, installments, []), cents(16_000))
  assert.equal(calculateMonthlyCardCommitmentCents({ year: 2027, month: 1 }, statements, installments, []), cents(10_000))
  assert.equal(calculateMonthlyCardCommitmentCents({ year: 2027, month: 2 }, statements, installments, []), cents(10_000))
  assert.throws(() => buildCardStatements(card, [...installments, installments[0]], '2026-12-14'), /IDs must be unique/)
})

test('statement balance tracks multiple paid and planned payments without treating plans as paid', () => {
  const card = makeCard()
  const installments = createInstallmentSchedule(makePurchase(), card)
  const statement = buildCardStatements(card, installments, '2026-12-14')[0]
  const payment = (id: string, amount: number, status: CardStatementPayment['status']): CardStatementPayment => ({
    id, userId: card.userId, kind: 'transfer', purpose: 'card_statement_payment', description: 'Pagamento fictício',
    amountCents: cents(amount), currency: 'BRL', status, occurredOn: '2026-12-20', fromAccountId: 'account-demo',
    cardId: card.id, statementId: statement.id,
  })
  const payments = [payment('paid-1', 2_000, 'paid'), payment('paid-2', 3_000, 'paid'),
    payment('confirmed-1', 1_000, 'confirmed'), payment('forecast-1', 1_000, 'forecast')]
  const balance = calculateCardStatementBalance(statement, installments, payments)
  assert.equal(balance.totalCents, cents(10_000))
  assert.equal(balance.paidCents, cents(5_000))
  assert.equal(balance.confirmedPaymentsCents, cents(1_000))
  assert.equal(balance.forecastPaymentsCents, cents(1_000))
  assert.equal(balance.outstandingCents, cents(5_000))
  assert.equal(balance.status, 'partially_paid')
  assert.throws(() => calculateCardStatementBalance(statement, installments, [
    ...payments, payment('paid-over', 3_001, 'paid'),
  ]), /cannot exceed/)

  const fullyPaid = calculateCardStatementBalance(statement, installments, [payment('paid-full', 10_000, 'paid')])
  assert.equal(fullyPaid.outstandingCents, cents(0))
  assert.equal(fullyPaid.status, 'paid')
})

test('separates issuer total from personal share and creates one receivable per responsible person', () => {
  const card = makeCard()
  const purchase = makePurchase(100_000, 1, [
    { owner: selfOwner, amountCents: cents(70_000) },
    { owner: familyOwner, amountCents: cents(30_000) },
  ])
  const installments = createInstallmentSchedule(purchase, card)
  const statement = buildCardStatements(card, installments, '2026-12-14')[0]
  const responsibility = calculateCardStatementResponsibility(statement, installments)
  const receivables = createPurchaseReceivables(purchase)
  const receivable = receivables[0]

  assert.equal(responsibility.totalDueToIssuerCents, cents(100_000))
  assert.equal(responsibility.personalResponsibilityCents, cents(70_000))
  assert.equal(responsibility.thirdPartyReceivablesCents, cents(30_000))
  assert.deepEqual(responsibility.amountsByPerson, [{ personId: familyOwner.personId, amountCents: cents(30_000) }])
  assert.equal(receivables.length, 1)
  assert.equal(receivable.sourcePurchaseId, purchase.id)
  assert.equal(receivable.sourceEntryId, undefined)
  assert.equal(calculateReceivableBalance(receivable, purchase, receivables, []).outstandingCents, cents(30_000))
  assert.throws(() => calculateReceivableBalance(receivable, purchase, [receivable, { ...receivable, id: 'duplicate-debt' }], []), /totals cannot exceed/)
})

test('manual available card limit is validated but never inferred from installments', () => {
  const card = makeCard({ creditLimitCents: cents(500_000), availableLimitCents: cents(125_000) })
  validateCreditCard(card)
  assert.throws(() => validateCreditCard({ ...card, availableLimitCents: cents(500_001) }), /cannot exceed/)
  assert.throws(() => validateCreditCard({ ...card, closingDay: 0 }), /from 1 to 31/)
})

test('partial, multiple and confirmed card payments reduce only paid amounts and cannot exceed invoice', () => {
  const installments = createInstallmentSchedule(makePurchase(), makeCard())
  const installment = { ...installments[0], status: 'confirmed' as const }
  const statement: CardStatement = {
    id: 'statement-partial-demo', cardId: 'card-demo-1', billingMonth: { year: 2026, month: 12 },
    closingOn: '2026-12-15', dueOn: '2026-12-20', installmentIds: [installment.id], additionalExpenseEntryIds: [], status: 'closed',
  }
  const payment = (id: string, amountCents: number, status: CardStatementPayment['status']): CardStatementPayment => ({
    id, userId: 'user-demo', kind: 'transfer', purpose: 'card_statement_payment', description: 'Pagamento de fatura demo',
    amountCents: cents(amountCents), currency: 'BRL', status, occurredOn: '2026-12-20', fromAccountId: 'checking-demo',
    cardId: statement.cardId, statementId: statement.id,
  })
  const first = payment('payment-partial-1', 2_000, 'paid')
  const second = payment('payment-partial-2', 3_000, 'paid')
  const confirmed = payment('payment-confirmed', 5_000, 'confirmed')
  const forecast = payment('payment-forecast', 1_000, 'forecast')

  assert.equal(calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], [installment], [first]), cents(8_000))
  assert.equal(calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], [installment], [first, second]), cents(5_000))
  assert.equal(calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], [installment], [first, second, confirmed]), cents(5_000))
  assert.equal(calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], [installment], [confirmed, forecast]), cents(10_000))
  assert.throws(() => calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], [installment], [
    first, second, payment('payment-over', 5_001, 'confirmed'),
  ]), /cannot exceed/)
})

test('cancelled card statement and cancelled ledger entries do not remain in pending totals', () => {
  const installments = createInstallmentSchedule(makePurchase(), makeCard())
  const installment = { ...installments[0], status: 'cancelled' as const }
  const statement: CardStatement = {
    id: 'statement-cancelled-demo', cardId: 'card-demo-1', billingMonth: { year: 2026, month: 12 },
    closingOn: '2026-12-15', dueOn: '2026-12-20', installmentIds: [installment.id], additionalExpenseEntryIds: [], status: 'cancelled',
  }
  assert.equal(calculateMonthlyCardCommitmentCents(statement.billingMonth, [statement], [installment], []), cents(0))
  assert.throws(() => calculateMonthlyCardCommitmentCents(
    statement.billingMonth, [statement], [installments[0]], [],
  ), /cannot contain active expense entries/)
  assert.equal(summarizeLedgerByStatus([installment]).expenses.forecast, cents(0))
})

test('future installments remain forecast and cross month and year boundaries', () => {
  const purchase = makePurchase(10_001, 3, [{ owner: selfOwner, amountCents: cents(10_001) }], 'forecast')
  const installments = createInstallmentSchedule(purchase, makeCard({ dueDay: 31 }))
  const summary = summarizeLedgerByStatus(installments)

  assert.deepEqual(installments.map((item) => item.billingMonth), [
    { year: 2026, month: 12 }, { year: 2027, month: 1 }, { year: 2027, month: 2 },
  ])
  assert.deepEqual(installments.map((item) => item.dueOn), ['2026-12-31', '2027-01-31', '2027-02-28'])
  assert.deepEqual(installments.map((item) => item.amountCents), [3_334, 3_334, 3_333])
  assert.equal(summary.expenses.forecast, cents(10_001))
  assert.equal(summary.expenses.confirmed, cents(0))
  assert.equal(summary.expenses.paid, cents(0))
})

test('derives the first statement before, on and after closing day across year boundaries', () => {
  const card = makeCard({ closingDay: 15, dueDay: 10 })
  const before = createInstallmentSchedule({ ...makePurchase(100, 1), purchasedOn: '2026-12-14' }, card)[0]
  const on = createInstallmentSchedule({ ...makePurchase(100, 1), purchasedOn: '2026-12-15' }, card)[0]
  const after = createInstallmentSchedule({ ...makePurchase(100, 1), purchasedOn: '2026-12-16' }, card)[0]
  assert.deepEqual(before.billingMonth, { year: 2026, month: 12 })
  assert.deepEqual(on.billingMonth, { year: 2026, month: 12 })
  assert.deepEqual(after.billingMonth, { year: 2027, month: 1 })
  assert.equal(before.dueOn, '2027-01-10')
  assert.throws(() => createInstallmentSchedule({ ...makePurchase(), cardId: 'other-card' }, card), /supplied user card cycle/)
})

test('clamps installment due dates in leap February and 30-day months', () => {
  const leap = createInstallmentSchedule({ ...makePurchase(2, 2), purchasedOn: '2028-01-16' }, makeCard({ dueDay: 31 }))
  const thirtyDay = createInstallmentSchedule({ ...makePurchase(2, 2), purchasedOn: '2026-03-16' }, makeCard({ dueDay: 31 }))
  assert.deepEqual(leap.map((item) => item.dueOn), ['2028-02-29', '2028-03-31'])
  assert.deepEqual(thirtyDay.map((item) => item.dueOn), ['2026-04-30', '2026-05-31'])
})

test('uses the effective closing day when the configured day exceeds February length', () => {
  const nonLeap = createInstallmentSchedule(
    { ...makePurchase(100, 1), purchasedOn: '2027-02-28' },
    makeCard({ closingDay: 31, dueDay: 31 }),
  )[0]
  const leap = createInstallmentSchedule(
    { ...makePurchase(100, 1), purchasedOn: '2028-02-29' },
    makeCard({ closingDay: 31, dueDay: 31 }),
  )[0]
  assert.deepEqual(nonLeap.billingMonth, { year: 2027, month: 2 })
  assert.deepEqual(leap.billingMonth, { year: 2028, month: 2 })
  assert.equal(nonLeap.dueOn, '2027-03-31')
  assert.equal(leap.dueOn, '2028-03-31')
})

test('an expense reversal links to its original and offsets expense rather than income', () => {
  const original = makeExpense('expense-demo-reversal', 10_000, [
    { owner: selfOwner, amountCents: cents(10_000) },
  ])
  const reversal = createExpenseReversal(original, cents(2_500), 'refund-demo-1', '2026-12-18', [original])
  const summary = summarizeLedgerByStatus([original, reversal])

  assert.equal(reversal.reversesEntryId, original.id)
  assert.equal(reversal.kind, 'expense_reversal')
  assert.equal(summary.expenses.paid, cents(7_500))
  assert.equal(summary.income.paid, cents(0))
  assert.throws(() => createExpenseReversal(original, cents(8_000), 'refund-demo-2', '2026-12-19', [original, reversal]), /cannot exceed/)
})

test('accumulates partial reversals by owner, allows a full reversal and rejects over-refunds', () => {
  const original = makeExpense('expense-demo-mixed-refund', 3, [
    { owner: selfOwner, amountCents: cents(1) },
    { owner: familyOwner, amountCents: cents(2) },
  ])
  const first = createExpenseReversal(original, cents(1), 'refund-mixed-1', '2026-12-18', [original])
  const second = createExpenseReversal(original, cents(1), 'refund-mixed-2', '2026-12-19', [original, first])
  const final = createExpenseReversal(original, cents(1), 'refund-mixed-3', '2026-12-20', [original, first, second])
  assert.equal(summarizeLedgerByStatus([original, first, second, final]).expenses.paid, cents(0))
  assert.throws(() => createExpenseReversal(original, cents(1), 'refund-mixed-4', '2026-12-21', [original, first, second, final]), /cannot exceed/)
})

test('receivable collections are not classified as income', () => {
  const collection: ReceivableCollectionEntry = {
    id: 'collection-demo-1', userId: 'user-demo', kind: 'receivable_collection',
    description: 'Reembolso de demonstração', amountCents: cents(4_000), currency: 'BRL',
    status: 'paid', occurredOn: '2026-12-22', receivableId: 'receivable-demo-1', accountId: 'checking-demo-1',
  }
  const summary = summarizeLedgerByStatus([collection])

  assert.equal(summary.income.paid, cents(0))
  assert.equal(summary.receivableCollections.paid, cents(4_000))
})

test('receivables validate responsibility, pending status, cancellation and settlement limits', () => {
  const source = makeExpense('expense-receivable-state-demo', 10_000, [
    { owner: selfOwner, amountCents: cents(6_000) },
    { owner: familyOwner, amountCents: cents(4_000) },
  ])
  const receivable: Receivable = {
    id: 'receivable-state-demo', userId: 'user-demo', personId: familyOwner.personId,
    sourceEntryId: source.id, amountCents: cents(4_000), status: 'confirmed',
  }
  const collection = (id: string, amount: number, status: ReceivableSettlement['status']): ReceivableSettlement => ({
    id, userId: receivable.userId, kind: 'receivable_collection', receivableId: receivable.id, accountId: 'checking-demo',
    description: 'Recebimento de demonstração', amountCents: cents(amount), currency: 'BRL', status, occurredOn: '2026-12-20',
  })
  const confirmed = collection('collection-confirmed', 1_500, 'confirmed')
  const received = collection('collection-paid', 1_000, 'paid')
  const balance = calculateReceivableBalance(receivable, source, [receivable], [confirmed, received])
  assert.equal(balance.receivedCents, cents(1_000))
  assert.equal(balance.expectedCents, cents(1_500))
  assert.equal(balance.outstandingCents, cents(3_000))
  assert.equal(calculateReceivableBalance(receivable, source, [receivable], [confirmed]).receivedCents, cents(0))
  assert.throws(() => calculateReceivableBalance(receivable, source, [receivable], [confirmed, received, collection('collection-over', 1_501, 'forecast')]), /cannot exceed/)
  const oversized = { ...receivable, amountCents: cents(4_001) }
  assert.throws(() => calculateReceivableBalance(oversized, source, [oversized], []), /cannot exceed/)
  assert.throws(() => calculateReceivableBalance({ ...receivable, status: 'paid' }, source, [receivable], [confirmed, received]), /fully received/)

  const cancelledReceivable = { ...receivable, status: 'cancelled' as const }
  const cancelled = calculateReceivableBalance(cancelledReceivable, source, [cancelledReceivable], [received])
  assert.equal(cancelled.outstandingCents, cents(0))
  assert.equal(cancelled.expectedCents, cents(0))
  assert.equal(cancelled.cancelledCents, cents(3_000))
  assert.throws(() => calculateReceivableBalance(receivable, { ...source, status: 'cancelled' }, [receivable], []), /cancelled source/)
  const duplicateOwed = { ...receivable, id: 'receivable-duplicate-demo' }
  assert.throws(() => calculateReceivableBalance(receivable, source, [receivable, duplicateOwed], []), /totals cannot exceed/)
})

test('cancelled expense entries do not contribute to ledger totals', () => {
  const cancelled = makeExpense('expense-cancelled-demo', 1_000, [
    { owner: selfOwner, amountCents: cents(1_000) },
  ], 'cancelled')
  assert.equal(summarizeLedgerByStatus([cancelled]).expenses.forecast, cents(0))
  assert.equal(summarizeLedgerByStatus([cancelled]).expenses.confirmed, cents(0))
  assert.equal(summarizeLedgerByStatus([cancelled]).expenses.paid, cents(0))
})

test('rejects unsafe cent values, zero-value installments, and allocations that do not close', () => {
  assert.throws(() => cents(1.5), /safe integer/)
  assert.throws(() => cents(Number.MAX_SAFE_INTEGER + 1), /safe integer/)
  assert.throws(() => distributeInstallmentAmounts(cents(2), 3), /at least one cent/)
  assert.throws(() => validateResponsibilityAllocations(cents(100), [
    { owner: selfOwner, amountCents: cents(99) },
  ]), /add up exactly/)
})
