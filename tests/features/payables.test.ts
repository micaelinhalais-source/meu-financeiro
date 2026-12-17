import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cents, createExpenseEntry, createIncomeEntry, summarizeLedgerByStatus, type CardPurchase, type CreditCard, type PayablePaymentEntry, type ReceivableCollectionEntry, type RecurringExpense } from '../../src/features/transactions/domain/index.ts'
import { LocalFinancialRepository } from '../../src/features/transactions/application/FinancialRepository.ts'
import type { KeyValueStorage } from '../../src/features/transactions/application/TransactionRepository.ts'
import { createTransactionRecord } from '../../src/features/transactions/application/transactionRecords.ts'

class Storage implements KeyValueStorage {
  private readonly values = new Map<string, string>()
  failNextWrite = false
  getItem(key: string) { return this.values.get(key) ?? null }
  removeItem(key: string) { this.values.delete(key) }
  setItem(key: string, value: string) {
    if (this.failNextWrite) { this.failNextWrite = false; throw new Error('simulated storage failure') }
    this.values.set(key, value)
  }
}

const shares = [
  { owner: { kind: 'self' } as const, weight: 2 },
  { owner: { kind: 'third_party', personId: 'person-demo' } as const, weight: 1 },
]

function fixedExpense(overrides: Partial<RecurringExpense> = {}): RecurringExpense {
  return {
    id: 'internet-demo', userId: 'user-demo', description: 'Internet de demonstração', categoryId: 'utilities',
    amountMode: 'fixed', expectedAmountCents: cents(9_999), frequency: 'monthly', nextDueOn: '2026-01-31',
    responsibilityShares: shares, active: true, ...overrides,
  }
}

function demoCard(): CreditCard {
  return {
    id: 'payable-card-demo', userId: 'user-demo', kind: 'credit_card', name: 'Cartão de demonstração',
    closingDay: 15, dueDay: 20, currency: 'BRL',
  }
}

function payablePayment(occurrenceId: string, id: string, amount: number, paymentMethod: PayablePaymentEntry['paymentMethod'] = 'pix'): PayablePaymentEntry {
  return {
    id, userId: 'user-demo', kind: 'transfer', purpose: 'payable_settlement', occurrenceId,
    paymentMethod, description: 'Pagamento fictício de conta', amountCents: cents(amount), currency: 'BRL',
    status: 'paid', occurredOn: '2026-01-30', accountLabel: 'Conta de demonstração',
  }
}

function makeOccurrencePurchase(occurrenceId: string, amountCents: number, allocations: CardPurchase['allocations'], id = 'utility-card-purchase-demo'): CardPurchase {
  return {
    id, sourceOccurrenceId: occurrenceId, userId: 'user-demo', cardId: 'payable-card-demo', currency: 'BRL',
    description: 'Conta de serviço paga com cartão', categoryId: 'utilities', purchasedOn: '2026-02-01',
    amountCents: cents(amountCents), installmentCount: 3, allocations, status: 'confirmed',
  }
}

test('persists recurring templates and generates monthly occurrences once across repository instances', async () => {
  const storage = new Storage()
  const repository = new LocalFinancialRepository(storage)
  await repository.createRecurringExpense(fixedExpense())
  const first = await repository.generateOccurrences('internet-demo', '2026-03-31')
  const second = await new LocalFinancialRepository(storage).generateOccurrences('internet-demo', '2026-03-31')
  assert.equal(first.length, 3)
  assert.equal(second.length, 3)
  assert.deepEqual((await repository.listRecurringOccurrences()).map((item) => item.id), first.map((item) => item.id))
  assert.deepEqual(first.map((item) => item.dueOn), ['2026-01-31', '2026-02-28', '2026-03-31'])
})

test('supports variable expenses without inventing an actual amount', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense({ id: 'water-demo', amountMode: 'variable', expectedAmountCents: cents(4_000) }))
  const [occurrence] = await repository.generateOccurrences('water-demo', '2026-01-31')
  assert.equal(occurrence.expectedAmountCents, cents(4_000))
  assert.equal(occurrence.amountCents, undefined)
  assert.equal(occurrence.allocations, undefined)
})

test('edits one occurrence or future occurrences while retaining prior history', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  const generated = await repository.generateOccurrences('internet-demo', '2026-04-30')
  const jan = { ...generated[0], dueOn: '2026-02-01' }
  await repository.updateRecurringOccurrence(jan, '2026-01-15')
  const updatedFuture = await repository.updateFutureOccurrences('internet-demo', '2026-03-01', {
    expectedAmountCents: 10_100, dueDay: 5,
  }, '2026-03-01')
  assert.equal(updatedFuture.length, 2)
  const all = await repository.listRecurringOccurrences('internet-demo')
  assert.equal(all[0].dueOn, '2026-02-01')
  assert.equal(all[0].amountCents, cents(9_999))
  assert.deepEqual(all.slice(2).map((item) => item.dueOn), ['2026-03-05', '2026-04-05'])
  assert.ok(all.slice(2).every((item) => item.amountCents === cents(10_100)))
  const updatedTemplate = (await repository.listRecurringExpenses())[0]
  assert.equal(updatedTemplate.expectedAmountCents, cents(9_999))
  assert.deepEqual(updatedTemplate.changes, [{ effectiveFrom: '2026-03-01', expectedAmountCents: cents(10_100), dueDay: 5 }])
  const future = await repository.generateOccurrences('internet-demo', '2026-06-30')
  assert.deepEqual(future.slice(-2).map((item) => [item.scheduledOn, item.dueOn, item.amountCents]), [
    ['2026-05-31', '2026-05-05', cents(10_100)], ['2026-06-30', '2026-06-05', cents(10_100)],
  ])
  await assert.rejects(() => repository.updateFutureOccurrences('internet-demo', '2026-02-01', { dueDay: 8 }, '2026-03-01'), /cannot begin before the current date/)
})

test('future recurrence edits preserve paid and cancelled occurrences', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense({ responsibilityShares: [{ owner: { kind: 'self' }, weight: 1 }] }))
  const generated = await repository.generateOccurrences('internet-demo', '2026-04-30')
  await repository.recordRecurringOccurrencePayment(generated[0].id, payablePayment(generated[0].id, 'paid-before-edit', 9_999))
  await repository.cancelRecurringOccurrence(generated[1].id, '2026-02-01')
  const cancelledBefore = (await repository.listRecurringOccurrences())[1]
  await repository.updateFutureOccurrences('internet-demo', '2026-02-01', { expectedAmountCents: 11_000, dueDay: 9 }, '2026-02-01')
  const all = await repository.listRecurringOccurrences()
  assert.equal(all[0].amountCents, cents(9_999))
  assert.deepEqual(all[1], cancelledBefore)
  assert.equal(all[2].amountCents, cents(11_000))
  assert.equal(all[2].dueOn, '2026-03-09')
})

test('future recurrence edits preserve a card-linked occurrence and update the remaining schedule', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createCreditCard(demoCard())
  await repository.createRecurringExpense(fixedExpense())
  const generated = await repository.generateOccurrences('internet-demo', '2026-04-30')
  const linked = generated[1]
  const purchase = makeOccurrencePurchase(linked.id, linked.amountCents!, linked.allocations!, 'linked-occurrence-purchase')
  await repository.registerRecurringOccurrenceCardPurchase(linked.id, purchase, {
    asOf: '2026-02-01', recordedAt: '2026-02-01T12:00:00.000Z',
  })
  const before = (await repository.listRecurringOccurrences())[1]
  await repository.updateFutureOccurrences('internet-demo', '2026-02-01', { expectedAmountCents: 12_000, dueDay: 7 }, '2026-02-01')
  const all = await repository.listRecurringOccurrences()
  assert.deepEqual(all[1], before)
  assert.equal(all[2].amountCents, cents(12_000))
  assert.equal(all[2].dueOn, '2026-03-07')
  const future = await repository.generateOccurrences('internet-demo', '2026-05-31')
  assert.equal(future.at(-1)?.amountCents, cents(12_000))
  assert.equal(future.at(-1)?.dueOn, '2026-05-07')
})

test('future recurrence edits update confirmed occurrences that have no settlement source', async () => {
  const storage = new Storage()
  const repository = new LocalFinancialRepository(storage)
  await repository.createRecurringExpense(fixedExpense())
  await repository.generateOccurrences('internet-demo', '2026-03-31')
  const snapshot = JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!)
  snapshot.recurringOccurrences[1].status = 'confirmed'
  storage.setItem('meu-financeiro:financial-data:v3', JSON.stringify(snapshot))
  const [confirmedBefore] = (await repository.listRecurringOccurrences()).slice(1)

  const updated = await repository.updateFutureOccurrences('internet-demo', '2026-02-01', { expectedAmountCents: 10_500, dueDay: 6 }, '2026-02-01')
  assert.equal(updated[0].status, 'confirmed')
  assert.equal(updated[0].amountCents, cents(10_500))
  assert.equal(updated[0].dueOn, '2026-02-06')
  assert.notDeepEqual(updated[0], confirmedBefore)
})

test('template edits do not rewrite the description snapshot on existing occurrences', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  await repository.generateOccurrences('internet-demo', '2026-01-31')
  await repository.updateRecurringExpense(fixedExpense({ description: 'Internet atualizado' }))
  assert.equal((await repository.listRecurringExpenses())[0].description, 'Internet atualizado')
  assert.equal((await repository.listRecurringOccurrences())[0].description, 'Internet de demonstração')
})

test('cancels a recurrence and its future unpaid occurrences but preserves earlier history', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  await repository.generateOccurrences('internet-demo', '2026-03-31')
  await repository.cancelRecurringExpense('internet-demo', '2026-02-01')
  const all = await repository.listRecurringOccurrences()
  assert.equal(all[0].status, 'forecast')
  assert.deepEqual(all.slice(1).map((item) => item.status), ['cancelled', 'cancelled'])
  assert.equal((await repository.listRecurringExpenses())[0].active, false)
  assert.equal((await repository.generateOccurrences('internet-demo', '2026-12-31')).length, 3)
})

test('cancels a single unpaid occurrence and rejects cancellation of a paid one', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  await repository.cancelRecurringOccurrence(occurrence.id, '2026-01-15')
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'cancelled')
  await assert.rejects(() => repository.updateRecurringOccurrence({ ...occurrence, status: 'paid' }, '2026-01-15'), /cancelled occurrences cannot be edited/)
})

test('blocks migration from v2 when the initialized v3 snapshot is missing', async () => {
  const storage = new Storage()
  const seeded = new LocalFinancialRepository(storage)
  const income = createIncomeEntry({
    id: 'legacy-payable-test-income', userId: 'user-demo', description: 'Receita fictícia preservada',
    amountCents: cents(12_345), currency: 'BRL', status: 'paid', occurredOn: '2026-02-03', categoryId: 'other',
  })
  const record = createTransactionRecord({
    id: income.id, userId: income.userId, kind: 'income', description: income.description,
    amountCents: income.amountCents, currency: income.currency, status: income.status,
    occurredOn: income.occurredOn, categoryId: income.categoryId!, paymentMethod: 'pix',
    createdAt: '2026-02-03T12:00:00.000Z',
  })
  const card: CreditCard = {
    id: 'migration-card-demo', userId: 'user-demo', kind: 'credit_card', name: 'Cartão fictício',
    closingDay: 15, dueDay: 20, currency: 'BRL',
  }
  await seeded.create(record)
  await seeded.createCreditCard(card)
  const current = JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!)
  const old = { ...current, version: 2 }
  delete old.recurringExpenses
  delete old.recurringOccurrences
  const raw = JSON.stringify(old)
  storage.removeItem('meu-financeiro:financial-data:v3')
  storage.setItem('meu-financeiro:financial-data:v2', raw)
  const repository = new LocalFinancialRepository(storage)
  await assert.rejects(() => repository.list(), /missing after prior initialization/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), null)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v2'), raw)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), 'true')
})

test('blocks v2 migration when no evidence distinguishes first migration from snapshot loss', async () => {
  const storage = new Storage()
  const raw = JSON.stringify({
    version: 2, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  storage.setItem('meu-financeiro:financial-data:v2', raw)
  await assert.rejects(() => new LocalFinancialRepository(storage).list(), /cannot be distinguished safely/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v2'), raw)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), null)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), null)
})

test('blocks an absent v3 snapshot when initialization evidence and stale v2 both exist', async () => {
  const storage = new Storage()
  const oldV2 = JSON.stringify({
    version: 2, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  storage.setItem('meu-financeiro:financial-data:v2', oldV2)
  storage.setItem('meu-financeiro:financial-data:v3:initialized', 'true')
  await assert.rejects(() => new LocalFinancialRepository(storage).list(), /missing after prior initialization/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), null)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v2'), oldV2)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), 'true')
})

test('blocks an empty v3 snapshot instead of loading an older v2 snapshot', async () => {
  const storage = new Storage()
  const oldV2 = JSON.stringify({
    version: 2, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  storage.setItem('meu-financeiro:financial-data:v3', '')
  storage.setItem('meu-financeiro:financial-data:v2', oldV2)
  storage.setItem('meu-financeiro:financial-data:v3:initialized', 'true')
  await assert.rejects(() => new LocalFinancialRepository(storage).list(), /empty and may have been truncated/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), '')
  assert.equal(storage.getItem('meu-financeiro:financial-data:v2'), oldV2)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), 'true')
})

test('first initialization writes an empty v3 snapshot and persistent evidence only without older history', async () => {
  const storage = new Storage()
  const repository = new LocalFinancialRepository(storage)
  assert.deepEqual(await repository.list(), [])
  assert.equal(JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!).version, 3)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), 'true')
})

test('records initialization evidence when adopting an existing valid v3 snapshot', async () => {
  const storage = new Storage()
  const repository = new LocalFinancialRepository(storage)
  const card = demoCard()
  await repository.createCreditCard(card)
  storage.removeItem('meu-financeiro:financial-data:v3:initialized')
  storage.setItem('meu-financeiro:financial-data:v2', JSON.stringify({
    version: 2, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  }))

  assert.deepEqual(await new LocalFinancialRepository(storage).listCreditCards(), [card])
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), 'true')
})

test('blocks v2 recovery when an invalid v3 snapshot cannot be proven equal to the older source', async () => {
  const storage = new Storage()
  const invalidCurrent = JSON.stringify({
    version: 3, auditLog: [], transactions: [{}], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [], recurringExpenses: [], recurringOccurrences: [],
  })
  const previous = JSON.stringify({
    version: 2, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  storage.setItem('meu-financeiro:financial-data:v3', invalidCurrent)
  storage.setItem('meu-financeiro:financial-data:v2', previous)
  const repository = new LocalFinancialRepository(storage)
  await assert.rejects(() => repository.recoverFromPreviousSnapshot(), /Recovery is blocked/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), invalidCurrent)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:recovery-backup'), null)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v2'), previous)
})

test('restores v2 only when the incomplete v3 core exactly matches the preserved source', async () => {
  const storage = new Storage()
  const previous = JSON.stringify({
    version: 2, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  const current = JSON.stringify({
    version: 3, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  storage.setItem('meu-financeiro:financial-data:v3', current)
  storage.setItem('meu-financeiro:financial-data:v2', previous)
  await new LocalFinancialRepository(storage).recoverFromPreviousSnapshot()
  assert.equal(JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!).version, 3)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:recovery-backup'), current)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v2'), previous)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), 'true')
})

test('blocks stale v2 recovery when current v3 contains newer financial records', async () => {
  const storage = new Storage()
  const previous = JSON.stringify({
    version: 2, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  const current = JSON.stringify({
    version: 3, auditLog: [], transactions: [],
    ledgerMovements: [{ id: 'new-payment', kind: 'transfer', purpose: 'card_statement_payment' }],
    creditCards: [{ id: 'new-card' }], cardPurchases: [{ id: 'new-purchase' }],
    cardStatements: [{ id: 'new-statement' }], receivables: [{ id: 'new-receivable' }],
    recurringExpenses: [], recurringOccurrences: [],
  })
  storage.setItem('meu-financeiro:financial-data:v3', current)
  storage.setItem('meu-financeiro:financial-data:v2', previous)
  await assert.rejects(() => new LocalFinancialRepository(storage).recoverFromPreviousSnapshot(), /Recovery is blocked/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), current)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v2'), previous)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:recovery-backup'), null)
  const preserved = JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!)
  assert.equal(preserved.creditCards[0].id, 'new-card')
  assert.equal(preserved.cardPurchases[0].id, 'new-purchase')
  assert.equal(preserved.ledgerMovements[0].id, 'new-payment')
  assert.equal(preserved.receivables[0].id, 'new-receivable')
})

test('recurrence records stay separate from the ledger and cannot create duplicate expenses', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  await repository.generateOccurrences('internet-demo', '2026-01-31')
  assert.deepEqual(await repository.list(), [])
  assert.deepEqual(await repository.listLedgerEntries(), [])
})

test('partial and full PIX payments keep one canonical expense and repeated requests are idempotent', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  const first = payablePayment(occurrence.id, 'payable-payment-1', 4_000)
  await repository.recordRecurringOccurrencePayment(occurrence.id, first)
  await repository.recordRecurringOccurrencePayment(occurrence.id, first)
  await assert.rejects(() => repository.recordRecurringOccurrencePayment(occurrence.id, { ...first, amountCents: cents(4_001) }), /different data/)
  assert.equal((await repository.list()).filter((item) => item.entry.source?.kind === 'recurring_occurrence').length, 1)
  assert.equal((await repository.listPayablePayments(occurrence.id)).length, 1)
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'confirmed')
  const second = payablePayment(occurrence.id, 'payable-payment-2', 5_999, 'transfer')
  await repository.recordRecurringOccurrencePayment(occurrence.id, second)
  assert.equal((await repository.list())[0].entry.status, 'paid')
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'paid')
  assert.equal((await repository.listPayablePayments(occurrence.id)).length, 2)
  const summary = summarizeLedgerByStatus(await repository.listLedgerEntries())
  assert.equal(summary.expenses.paid, cents(9_999))
  assert.equal(summary.transfers.paid, cents(9_999))
  assert.equal(summary.income.paid, cents(0))
  const duplicateExpense = createExpenseEntry({
    id: 'manual-recurring-duplicate', userId: 'user-demo', description: 'Despesa duplicada', amountCents: cents(9_999),
    currency: 'BRL', status: 'paid', occurredOn: occurrence.dueOn, categoryId: 'utilities',
    source: { kind: 'recurring_occurrence', id: occurrence.id }, allocations: occurrence.allocations!,
  })
  await assert.rejects(() => repository.create({
    id: duplicateExpense.id, origin: 'user', entry: duplicateExpense, paymentMethod: 'pix', createdAt: '2026-01-30T12:00:00.000Z',
  }), /through occurrence settlement/)
})

test('accepts equal partial payments with distinct IDs as separate legitimate movements', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense({ responsibilityShares: [{ owner: { kind: 'self' }, weight: 1 }] }))
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  await repository.recordRecurringOccurrencePayment(occurrence.id, payablePayment(occurrence.id, 'equal-payment-a', 1_000))
  await repository.recordRecurringOccurrencePayment(occurrence.id, payablePayment(occurrence.id, 'equal-payment-b', 1_000))
  const payments = await repository.listPayablePayments(occurrence.id)
  assert.equal(payments.length, 2)
  assert.equal(payments[0].amountCents, payments[1].amountCents)
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'confirmed')
})

test('rejects payments that reference a missing occurrence', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await assert.rejects(
    () => repository.recordRecurringOccurrencePayment('missing-occurrence', payablePayment('missing-occurrence', 'orphan-payment', 100)),
    /Recurring occurrence does not exist/,
  )
})

test('rejects an overpayment without changing the occurrence or ledger', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  await assert.rejects(() => repository.recordRecurringOccurrencePayment(occurrence.id, payablePayment(occurrence.id, 'too-much', 10_000)), /cannot exceed/)
  assert.deepEqual(await repository.list(), [])
  assert.deepEqual(await repository.listPayablePayments(), [])
})

test('supports a cash settlement without adding an income entry', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense({ id: 'cash-bill', responsibilityShares: [{ owner: { kind: 'self' }, weight: 1 }] }))
  const [occurrence] = await repository.generateOccurrences('cash-bill', '2026-01-31')
  await repository.recordRecurringOccurrencePayment(occurrence.id, payablePayment(occurrence.id, 'cash-settlement-demo', 9_999, 'cash'))
  const summary = summarizeLedgerByStatus(await repository.listLedgerEntries())
  assert.equal(summary.expenses.paid, cents(9_999))
  assert.equal(summary.income.paid, cents(0))
  assert.equal(summary.transfers.paid, cents(9_999))
})

test('creates third-party receivables from the occurrence split and collections remain non-income', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  await repository.recordRecurringOccurrencePayment(occurrence.id, payablePayment(occurrence.id, 'shared-bill-payment', 9_999))
  const [receivable] = await repository.listReceivables()
  assert.equal(receivable.sourceEntryId, `payable-expense:${occurrence.id}`)
  assert.equal(receivable.personId, 'person-demo')
  assert.equal(receivable.amountCents, cents(3_333))
  const first: ReceivableCollectionEntry = {
    id: 'shared-receipt-part', userId: 'user-demo', kind: 'receivable_collection', receivableId: receivable.id,
    accountId: 'account-manual-text', description: 'Reembolso parcial fictício', amountCents: cents(1_000),
    currency: 'BRL', status: 'paid', occurredOn: '2026-02-02',
  }
  await repository.recordReceivableCollection(first)
  assert.equal((await repository.listReceivables())[0].status, 'confirmed')
  await repository.recordReceivableCollection({ ...first, id: 'shared-receipt-final', amountCents: cents(2_333) })
  assert.equal((await repository.listReceivables())[0].status, 'paid')
  const summary = summarizeLedgerByStatus(await repository.listLedgerEntries())
  assert.equal(summary.income.paid, cents(0))
  assert.equal(summary.receivableCollections.paid, cents(3_333))
})

test('card payment creates only card installments as expenses and keeps due date separate from statement competence', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createCreditCard(demoCard())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  const purchase = makeOccurrencePurchase(occurrence.id, occurrence.amountCents!, occurrence.allocations!)
  const options = { asOf: '2026-02-01', recordedAt: '2026-02-01T12:00:00.000Z' }
  const bundle = await repository.registerRecurringOccurrenceCardPurchase(occurrence.id, purchase, options)
  await repository.registerRecurringOccurrenceCardPurchase(occurrence.id, purchase, options)
  await assert.rejects(() => repository.registerRecurringOccurrenceCardPurchase(occurrence.id, {
    ...purchase, amountCents: cents(occurrence.amountCents! + 1),
  }, options), /different data/)
  await assert.rejects(() => repository.registerRecurringOccurrenceCardPurchase(occurrence.id, {
    ...purchase, cardId: 'different-card-id',
  }, options), /different data/)
  await assert.rejects(() => repository.registerRecurringOccurrenceCardPurchase(occurrence.id, {
    ...purchase, allocations: [
      { owner: { kind: 'self' }, amountCents: cents(occurrence.amountCents! - 1) },
      { owner: { kind: 'third_party', personId: 'person-demo' }, amountCents: cents(1) },
    ],
  }, options), /different data/)
  assert.equal(bundle.installments.length, 3)
  assert.equal((await repository.list()).filter((item) => item.entry.source?.kind === 'recurring_occurrence').length, 0)
  assert.equal((await repository.list()).filter((item) => item.origin === 'card').length, 3)
  assert.equal((await repository.listRecurringOccurrences())[0].dueOn, '2026-01-31')
  assert.deepEqual(bundle.installments.map((item) => item.billingMonth.month), [2, 3, 4])
  assert.equal((await repository.listCardPurchases())[0].purchasedOn, '2026-02-01')
})

test('rejects active card purchases linked to an incompatible occurrence', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createCreditCard(demoCard())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  const purchase = makeOccurrencePurchase('another-occurrence', occurrence.amountCents!, occurrence.allocations!)
  await assert.rejects(() => repository.registerRecurringOccurrenceCardPurchase(occurrence.id, purchase, {
    asOf: '2026-02-01', recordedAt: '2026-02-01T12:00:00.000Z',
  }), /different recurring occurrence/)
})

test('cancelling a linked card purchase reopens the occurrence without deleting card history', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createCreditCard(demoCard())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  const purchase = makeOccurrencePurchase(occurrence.id, occurrence.amountCents!, occurrence.allocations!)
  await repository.registerRecurringOccurrenceCardPurchase(occurrence.id, purchase, { asOf: '2026-02-01', recordedAt: '2026-02-01T12:00:00.000Z' })
  await repository.cancelCardPurchase(purchase.id, '2026-02-03')
  assert.equal((await repository.listCardPurchases())[0].status, 'cancelled')
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'forecast')
  assert.equal((await repository.listRecurringOccurrences())[0].actualSource, undefined)
  assert.equal((await repository.list()).length, 3)
  assert.ok((await repository.list()).every((item) => item.entry.status === 'cancelled'))
})

test('cancelling a card-linked occurrence cancels its purchase then preserves the occurrence as cancelled', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createCreditCard(demoCard())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  const purchase = makeOccurrencePurchase(occurrence.id, occurrence.amountCents!, occurrence.allocations!)
  await repository.registerRecurringOccurrenceCardPurchase(occurrence.id, purchase, { asOf: '2026-02-01', recordedAt: '2026-02-01T12:00:00.000Z' })
  await repository.cancelRecurringOccurrence(occurrence.id, '2026-02-03')
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'cancelled')
  assert.equal((await repository.listCardPurchases())[0].status, 'cancelled')
})

test('protects an already received third-party reimbursement when a linked card purchase is cancelled', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createCreditCard(demoCard())
  await repository.createRecurringExpense(fixedExpense())
  const [occurrence] = await repository.generateOccurrences('internet-demo', '2026-01-31')
  const purchase = makeOccurrencePurchase(occurrence.id, occurrence.amountCents!, occurrence.allocations!)
  await repository.registerRecurringOccurrenceCardPurchase(occurrence.id, purchase, { asOf: '2026-02-01', recordedAt: '2026-02-01T12:00:00.000Z' })
  const [receivable] = await repository.listReceivables()
  await repository.recordReceivableCollection({
    id: 'card-reimbursement-paid', userId: 'user-demo', kind: 'receivable_collection', receivableId: receivable.id,
    accountId: 'manual-account', description: 'Reembolso fictício', amountCents: receivable.amountCents,
    currency: 'BRL', status: 'paid', occurredOn: '2026-02-02',
  })
  await assert.rejects(() => repository.cancelCardPurchase(purchase.id, '2026-02-03'), /received third-party reimbursements/)
  assert.equal((await repository.listCardPurchases())[0].status, 'confirmed')
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'paid')
})

test('occurrence cancellation cascades to its canonical expense while preserving history and rejects settled cancellation', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  const occurrences = await repository.generateOccurrences('internet-demo', '2026-02-28')
  await repository.cancelRecurringOccurrence(occurrences[0].id, '2026-01-15')
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'cancelled')
  await repository.recordRecurringOccurrencePayment(occurrences[1].id, payablePayment(occurrences[1].id, 'cancel-after-paid', 1_000))
  await assert.rejects(() => repository.cancelRecurringOccurrence(occurrences[1].id, '2026-02-10'), /actual payments cannot be cancelled/)
  assert.equal((await repository.list()).length, 1)
})

test('expense reversals preserve source history and cannot exceed the original', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense({
    id: 'personal-bill', responsibilityShares: [{ owner: { kind: 'self' }, weight: 1 }],
  }))
  const [occurrence] = await repository.generateOccurrences('personal-bill', '2026-01-31')
  await repository.recordRecurringOccurrencePayment(occurrence.id, payablePayment(occurrence.id, 'personal-payment', 9_999))
  const partial = await repository.reverseRecurringOccurrenceExpense(occurrence.id, 'bill-refund-part', 3_000, '2026-02-05')
  const repeated = await repository.reverseRecurringOccurrenceExpense(occurrence.id, 'bill-refund-part', 3_000, '2026-02-05')
  assert.equal(repeated.id, partial.id)
  assert.equal(partial.amountCents, cents(3_000))
  const full = await repository.reverseRecurringOccurrenceExpense(occurrence.id, 'bill-refund-rest', 6_999, '2026-02-06')
  assert.equal(full.amountCents, cents(6_999))
  await assert.rejects(() => repository.reverseRecurringOccurrenceExpense(occurrence.id, 'bill-refund-extra', 1, '2026-02-07'), /cannot exceed/)
  assert.equal((await repository.list()).length, 3)
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'paid')
  assert.equal(summarizeLedgerByStatus(await repository.listLedgerEntries()).expenses.paid, cents(0))
  assert.equal(summarizeLedgerByStatus(await repository.listLedgerEntries()).transfers.paid, cents(9_999))
})

test('blocks a full reversal after only a partial payment without a cash refund flow', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense({
    id: 'partially-paid-bill', responsibilityShares: [{ owner: { kind: 'self' }, weight: 1 }],
  }))
  const [occurrence] = await repository.generateOccurrences('partially-paid-bill', '2026-01-31')
  await repository.recordRecurringOccurrencePayment(occurrence.id, payablePayment(occurrence.id, 'partial-only-payment', 3_000))
  await assert.rejects(
    () => repository.reverseRecurringOccurrenceExpense(occurrence.id, 'unsupported-full-refund', 9_999, '2026-02-05'),
    /cannot exceed the amount actually paid/,
  )
  assert.equal((await repository.list()).length, 1)
  assert.equal((await repository.listLedgerEntries()).filter((entry) => entry.kind === 'expense_reversal').length, 0)
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'confirmed')
  const partialReversal = await repository.reverseRecurringOccurrenceExpense(occurrence.id, 'supported-partial-reversal', 1_000, '2026-02-06')
  assert.equal(partialReversal.amountCents, cents(1_000))
  assert.equal((await repository.listRecurringOccurrences())[0].status, 'confirmed')
  const totals = summarizeLedgerByStatus(await repository.listLedgerEntries())
  assert.equal(totals.expenses.confirmed, cents(8_999))
  assert.equal(totals.transfers.paid, cents(3_000))
  assert.equal((await repository.listLedgerEntries()).filter((entry) => entry.kind === 'transfer').length, 1)
})

test('cancelling a recurrence uses occurrence operations and is idempotent', async () => {
  const repository = new LocalFinancialRepository(new Storage())
  await repository.createRecurringExpense(fixedExpense())
  await repository.generateOccurrences('internet-demo', '2026-03-31')
  await repository.cancelRecurringExpense('internet-demo', '2026-02-01')
  await repository.cancelRecurringExpense('internet-demo', '2026-02-01')
  assert.equal((await repository.listRecurringExpenses())[0].active, false)
  assert.deepEqual((await repository.listRecurringOccurrences()).map((item) => item.status), ['forecast', 'cancelled', 'cancelled'])
})
