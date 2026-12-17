import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildCardStatements, cents, createExpenseEntry, createExpenseReversal, createIncomeEntry, createInstallmentSchedule, summarizeLedgerByStatus, type CardInstallment, type CardPurchase, type CreditCard, type ResponsibilityAllocation } from '../../src/features/transactions/domain/index.ts'
import { LocalFinancialRepository } from '../../src/features/transactions/application/FinancialRepository.ts'
import type { KeyValueStorage } from '../../src/features/transactions/application/TransactionRepository.ts'
import { createTransactionRecord } from '../../src/features/transactions/application/transactionRecords.ts'
import { buildCardStatementViews, buildFutureCommitments, buildReceivableViews, summarizeCardMonth } from '../../src/features/cards/application/cardViews.ts'

const selfOwner = { kind: 'self' } as const
const familyOwner = { kind: 'third_party', personId: 'person-family-prototype' } as const

class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>()
  failNextWrite = false
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) {
    if (this.failNextWrite) {
      this.failNextWrite = false
      throw new Error('quota simulation')
    }
    this.values.set(key, value)
  }
}

class RacingStorage extends MemoryStorage {
  private snapshotReads = 0
  getItem(key: string) {
    if (key === 'meu-financeiro:financial-data:v3') {
      this.snapshotReads += 1
      if (this.snapshotReads === 2) {
        const externalCard = { ...makeCard(), id: 'external-card-demo' }
        super.setItem(key, JSON.stringify({
          version: 3, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [externalCard],
          cardPurchases: [], cardStatements: [], receivables: [], recurringExpenses: [], recurringOccurrences: [],
        }))
      }
    }
    return super.getItem(key)
  }
}

function makeCard(): CreditCard {
  return {
    id: 'card-local-demo', userId: 'user-local-demo', kind: 'credit_card', name: 'Cartão fictício',
    closingDay: 15, dueDay: 20, creditLimitCents: cents(500_000), availableLimitCents: cents(450_000), currency: 'BRL',
  }
}

function makePurchase(id = 'purchase-local-demo'): CardPurchase {
  const allocations: ResponsibilityAllocation[] = [
    { owner: selfOwner, amountCents: cents(20_000) },
    { owner: familyOwner, amountCents: cents(10_000) },
  ]
  return {
    id, userId: 'user-local-demo', cardId: 'card-local-demo', currency: 'BRL',
    description: 'Compra parcelada de demonstração', categoryId: 'shopping', purchasedOn: '2026-12-14',
    amountCents: cents(30_000), installmentCount: 3, allocations, status: 'confirmed',
  }
}

function makePayment(statementId: string, id: string, amount: number, status: 'forecast' | 'confirmed' | 'paid' | 'cancelled' = 'paid') {
  return {
    id, userId: 'user-local-demo', kind: 'transfer' as const, purpose: 'card_statement_payment' as const,
    description: 'Pagamento de fatura fictício', amountCents: cents(amount), currency: 'BRL' as const,
    status, occurredOn: '2026-12-20', fromAccountId: 'account-manual-demo', cardId: 'card-local-demo', statementId,
  }
}

test('blocks automatic v1 migration when no v3 initialization evidence exists', async () => {
  const storage = new MemoryStorage()
  const legacyExpense = createExpenseEntry({
    id: 'legacy-expense-demo', userId: 'user-local-demo', description: 'Despesa local fictícia', amountCents: cents(2_500),
    currency: 'BRL', status: 'paid', occurredOn: '2026-12-10', categoryId: 'food',
    allocations: [{ owner: selfOwner, amountCents: cents(2_500) }], source: { kind: 'manual', id: 'legacy-expense-demo' },
  })
  const legacyRecord = {
    id: legacyExpense.id, origin: 'user', entry: legacyExpense, paymentMethod: 'pix', createdAt: '2026-12-10T12:00:00.000Z',
  }
  const legacyReversal = createExpenseReversal(legacyExpense, cents(500), 'legacy-reversal-demo', '2026-12-12', [legacyExpense])
  const legacyReversalRecord = {
    id: legacyReversal.id, origin: 'user' as const, entry: legacyReversal, paymentMethod: 'refund' as const,
    createdAt: '2026-12-12T12:00:00.000Z',
  }
  const legacyIncome = createIncomeEntry({
    id: 'legacy-income-demo', userId: 'user-local-demo', description: 'Receita fictícia', amountCents: cents(4_000),
    currency: 'BRL', status: 'confirmed', occurredOn: '2026-12-11', categoryId: 'salary',
  })
  const legacyIncomeRecord = {
    id: legacyIncome.id, origin: 'user' as const, entry: legacyIncome, paymentMethod: 'transfer' as const,
    createdAt: '2026-12-11T12:00:00.000Z',
  }
  const legacy = JSON.stringify([legacyRecord, legacyIncomeRecord, legacyReversalRecord])
  storage.setItem('meu-financeiro:transactions:v1', legacy)
  const repository = new LocalFinancialRepository(storage)

  await assert.rejects(() => repository.list(), /cannot be distinguished safely/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), null)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), null)
  assert.equal(storage.getItem('meu-financeiro:transactions:v1'), legacy)
  assert.deepEqual(JSON.parse(storage.getItem('meu-financeiro:transactions:v1')!), [legacyRecord, legacyIncomeRecord, legacyReversalRecord])
})

test('preserves legacy data and blocks automatic migration without v3 evidence', async () => {
  const storage = new MemoryStorage()
  const entry = createIncomeEntry({
    id: 'legacy-retry-income', userId: 'user-local-demo', description: 'Receita fictícia', amountCents: cents(900),
    currency: 'BRL', status: 'paid', occurredOn: '2026-12-01', categoryId: 'other',
  })
  const record = { id: entry.id, origin: 'user' as const, entry, paymentMethod: 'pix' as const, createdAt: '2026-12-01T10:00:00Z' }
  const oldValue = JSON.stringify([record])
  storage.setItem('meu-financeiro:transactions:v1', oldValue)
  await assert.rejects(() => new LocalFinancialRepository(storage).list(), /cannot be distinguished safely/)
  assert.equal(storage.getItem('meu-financeiro:transactions:v1'), oldValue)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), null)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:initialized'), null)
})

test('blocks legacy recovery from an unreadable snapshot and preserves both sources', async () => {
  const storage = new MemoryStorage()
  const entry = createIncomeEntry({
    id: 'legacy-recovery-income', userId: 'user-local-demo', description: 'Entrada fictícia', amountCents: cents(1_000),
    currency: 'BRL', status: 'paid', occurredOn: '2026-12-01', categoryId: 'other',
  })
  const record = { id: entry.id, origin: 'user' as const, entry, paymentMethod: 'pix' as const, createdAt: '2026-12-01T10:00:00Z' }
  const invalid = '{invalid snapshot'
  const old = JSON.stringify([record])
  storage.setItem('meu-financeiro:financial-data:v3', invalid)
  storage.setItem('meu-financeiro:transactions:v1', old)
  const repository = new LocalFinancialRepository(storage)
  await assert.rejects(() => repository.list(), /inválido/)
  await assert.rejects(() => repository.recoverFromLegacySnapshot(), /Recovery is blocked/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), invalid)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:recovery-backup'), null)
  assert.equal(storage.getItem('meu-financeiro:transactions:v1'), old)
  await assert.rejects(() => new LocalFinancialRepository(storage).list(), /inv/)
  await assert.rejects(() => repository.recoverFromLegacySnapshot(), /Recovery is blocked/)
})

test('restores v1 only when the incomplete v3 core exactly matches the preserved records', async () => {
  const storage = new MemoryStorage()
  const entry = createIncomeEntry({
    id: 'safe-recovery-income', userId: 'user-local-demo', description: 'Entrada ficticia', amountCents: cents(1_200),
    currency: 'BRL', status: 'paid', occurredOn: '2026-12-01', categoryId: 'other',
  })
  const record = { id: entry.id, origin: 'user' as const, entry, paymentMethod: 'pix' as const, createdAt: '2026-12-01T10:00:00Z' }
  const current = JSON.stringify({
    version: 3, auditLog: [], transactions: [record], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [], receivables: [],
  })
  const legacy = JSON.stringify([record])
  storage.setItem('meu-financeiro:financial-data:v3', current)
  storage.setItem('meu-financeiro:transactions:v1', legacy)

  await new LocalFinancialRepository(storage).recoverFromLegacySnapshot()
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:recovery-backup'), current)
  assert.equal(storage.getItem('meu-financeiro:transactions:v1'), legacy)
  assert.deepEqual(await new LocalFinancialRepository(storage).list(), [record])
})

test('blocks stale v1 recovery when v3 contains cards, purchases, payments and receivables', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalFinancialRepository(storage)
  await repository.createCreditCard(makeCard())
  const bundle = await repository.registerCardPurchase(makePurchase('purchase-protected-demo'), {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00.000Z',
  })
  await repository.recordCardStatementPayment(makePayment(bundle.statements[0].id, 'statement-payment-protected-demo', 10_000))
  const [recentReceivable] = bundle.receivables
  const recentCollection = {
    id: 'recent-receipt-protected-demo', userId: recentReceivable.userId, kind: 'receivable_collection' as const,
    receivableId: recentReceivable.id, accountId: 'account-demo', description: 'Recebimento recente ficticio',
    amountCents: recentReceivable.amountCents, currency: 'BRL' as const, status: 'paid' as const, occurredOn: '2026-12-21',
  }
  await repository.recordReceivableCollection(recentCollection)
  const recentIncome = createIncomeEntry({
    id: 'recent-income-protected-demo', userId: 'user-local-demo', description: 'Entrada recente ficticia',
    amountCents: cents(7_500), currency: 'BRL', status: 'paid', occurredOn: '2026-12-21', categoryId: 'other',
  })
  await repository.create(createTransactionRecord({
    id: recentIncome.id, userId: recentIncome.userId, kind: 'income', description: recentIncome.description,
    amountCents: recentIncome.amountCents, currency: recentIncome.currency, status: recentIncome.status,
    occurredOn: recentIncome.occurredOn, categoryId: recentIncome.categoryId!, paymentMethod: 'transfer',
    createdAt: '2026-12-21T12:00:00.000Z',
  }))
  const current = JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!)
  current.recurringOccurrences = null
  const protectedSnapshot = JSON.stringify(current)
  const legacy = JSON.stringify([])
  storage.setItem('meu-financeiro:financial-data:v3', protectedSnapshot)
  storage.setItem('meu-financeiro:transactions:v1', legacy)

  await assert.rejects(() => repository.list(), /incompatíveis/)
  await assert.rejects(() => repository.recoverFromLegacySnapshot(), /Recovery is blocked/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), protectedSnapshot)
  assert.equal(storage.getItem('meu-financeiro:transactions:v1'), legacy)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3:recovery-backup'), null)
  const retained = JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!)
  assert.equal(retained.creditCards[0].id, 'card-local-demo')
  assert.equal(retained.cardPurchases[0].id, 'purchase-protected-demo')
  assert.equal(retained.ledgerMovements[0].id, 'statement-payment-protected-demo')
  assert.equal(retained.receivables[0].sourcePurchaseId, 'purchase-protected-demo')
  assert.ok(retained.ledgerMovements.some((entry: { id: string }) => entry.id === 'recent-receipt-protected-demo'))
  assert.ok(retained.transactions.some((record: { id: string }) => record.id === 'recent-income-protected-demo'))
  assert.ok(retained.transactions.some((record: { id: string; origin: string }) => record.origin === 'card' && record.id.includes('purchase-protected-demo')))
  assert.ok(retained.cardStatements.length > 0)
})

test('stores card, purchase, generated installments, statements and receivable in one source snapshot', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalFinancialRepository(storage)
  const card = makeCard()
  const purchase = { ...makePurchase(), personLabels: { [familyOwner.personId]: 'Pessoa fictícia' } }
  await repository.createCreditCard(card)
  const bundle = await repository.registerCardPurchase(purchase, {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00.000Z', receivableDueOn: '2027-01-20',
  })

  const records = await repository.list()
  const ledger = await repository.listLedgerEntries()
  assert.equal(records.length, 3)
  assert.ok(records.every((record) => record.origin === 'card' && record.paymentMethod === 'credit_card'))
  assert.ok(!records.some((record) => record.id === purchase.id))
  assert.equal(ledger.length, 3)
  assert.equal(summarizeLedgerByStatus(ledger).expenses.confirmed, cents(30_000))
  assert.equal((await repository.listCardPurchases(card.id)).length, 1)
  assert.equal((await new LocalFinancialRepository(storage).listCardPurchases(card.id))[0].personLabels?.[familyOwner.personId], 'Pessoa fictícia')
  assert.equal((await repository.listCardStatements(card.id)).length, 3)
  assert.equal(bundle.receivables.length, 1)
  assert.equal(bundle.receivables[0].amountCents, cents(10_000))
  assert.equal(bundle.receivables[0].sourcePurchaseId, purchase.id)
  assert.deepEqual(await repository.listReceivables(), bundle.receivables)

  await assert.rejects(() => repository.registerCardPurchase(purchase, {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:01:00.000Z',
  }), /already registered/)
  assert.equal((await repository.list()).length, 3)
  assert.equal((await repository.listCreditCards())[0].availableLimitCents, cents(450_000))
})

test('saves card invoice payments only as transfer movements and protects invoice totals', async () => {
  const repository = new LocalFinancialRepository(new MemoryStorage())
  const card = makeCard()
  await repository.createCreditCard(card)
  const bundle = await repository.registerCardPurchase(makePurchase(), {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00.000Z',
  })
  const firstStatement = bundle.statements[0]
  const expensesBefore = summarizeLedgerByStatus(await repository.listLedgerEntries()).expenses

  await assert.rejects(() => repository.recordCardStatementPayment(makePayment(firstStatement.id, 'overpay-demo', 10_001)), /cannot exceed/)
  assert.equal((await repository.listCardPayments()).length, 0)
  await repository.recordCardStatementPayment(makePayment(firstStatement.id, 'partial-payment-demo-1', 4_000))
  await assert.rejects(
    () => repository.recordCardStatementPayment(makePayment(firstStatement.id, 'partial-payment-demo-1', 4_000)),
    /financial movement ID already exists/,
  )
  await repository.recordCardStatementPayment(makePayment(firstStatement.id, 'partial-payment-demo-2', 6_000))

  const payments = await repository.listCardPayments(firstStatement.id)
  const statementRows = await repository.listCardStatements(card.id)
  const installmentRows = (await repository.list()).flatMap((record) => record.origin === 'card' ? [record.entry as CardInstallment] : [])
  const balance = (await import('../../src/features/transactions/domain/index.ts')).calculateCardStatementBalance(
    firstStatement, installmentRows, payments,
  )
  assert.equal(balance.totalCents, cents(10_000))
  assert.equal(balance.paidCents, cents(10_000))
  assert.equal(balance.outstandingCents, cents(0))
  assert.equal(balance.status, 'paid')
  assert.equal(statementRows.length, 3)

  const ledger = await repository.listLedgerEntries()
  const summary = summarizeLedgerByStatus(ledger)
  assert.deepEqual(summary.expenses, expensesBefore)
  assert.equal(summary.transfers.paid, cents(10_000))
  assert.equal(ledger.filter((entry) => entry.kind === 'expense').length, 3)
  assert.equal(ledger.filter((entry) => entry.kind === 'transfer' && entry.purpose === 'card_statement_payment').length, 2)
})

test('rejects duplicate manual expense registration for a card installment source', async () => {
  const repository = new LocalFinancialRepository(new MemoryStorage())
  const card = makeCard()
  await repository.createCreditCard(card)
  const bundle = await repository.registerCardPurchase(makePurchase(), {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00.000Z',
  })
  const installment = bundle.installments[0]
  const manualDuplicate = {
    id: 'manual-duplicate-demo', origin: 'user' as const, paymentMethod: 'pix' as const, createdAt: '2026-12-14T12:00:00.000Z',
    entry: { ...installment, id: 'manual-duplicate-demo' },
  }
  await assert.rejects(() => repository.create(manualDuplicate), /cartão devem ser registradas/)
  assert.equal((await repository.list()).length, 3)
})

test('keeps manual account transfers distinct from card statement expenses', async () => {
  const repository = new LocalFinancialRepository(new MemoryStorage())
  const income = createIncomeEntry({
    id: 'income-demo-card-test', userId: 'user-local-demo', description: 'Entrada fictícia', amountCents: cents(5_000),
    currency: 'BRL', status: 'paid', occurredOn: '2026-12-10', source: { kind: 'manual', id: 'income-demo-card-test' },
  })
  const record = createTransactionRecord({
    id: income.id, userId: income.userId, kind: 'income', description: income.description, amountCents: income.amountCents,
    currency: income.currency, status: income.status, occurredOn: income.occurredOn, categoryId: 'salary',
    paymentMethod: 'transfer', createdAt: '2026-12-10T12:00:00.000Z',
  })
  await repository.create(record)
  assert.equal((await repository.listLedgerEntries()).filter((entry) => entry.kind === 'income').length, 1)
})

test('updates a planned statement payment to paid without adding another movement', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalFinancialRepository(storage)
  const card = makeCard()
  await repository.createCreditCard(card)
  const purchase = makePurchase('purchase-payment-state-demo')
  const bundle = await repository.registerCardPurchase(purchase, { asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00Z' })
  const statement = bundle.statements[0]
  const payment = makePayment(statement.id, 'planned-payment-demo', 10_000, 'forecast')
  await repository.recordCardStatementPayment(payment)
  const beforeCount = (await repository.listCardPayments()).length
  await repository.updateCardStatementPayment({ ...payment, status: 'paid' })
  assert.equal((await repository.listCardPayments()).length, beforeCount)
  const newRepository = new LocalFinancialRepository(storage)
  const savedPayments = await newRepository.listCardPayments(statement.id)
  const balance = (await import('../../src/features/transactions/domain/index.ts')).calculateCardStatementBalance(
    statement, bundle.installments, savedPayments,
  )
  assert.equal(balance.paidCents, cents(10_000))
  assert.equal(balance.outstandingCents, cents(0))
  assert.equal(summarizeLedgerByStatus(await newRepository.listLedgerEntries()).expenses.confirmed, cents(30_000))
})

test('records partial and full receivable collections once and never as income', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalFinancialRepository(storage)
  await repository.createCreditCard(makeCard())
  const bundle = await repository.registerCardPurchase(makePurchase('purchase-collection-demo'), {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00Z',
  })
  const receivable = bundle.receivables[0]
  const collection = (id: string, amount: number) => ({
    id, userId: receivable.userId, kind: 'receivable_collection' as const,
    description: 'Reembolso fictício', amountCents: cents(amount), currency: 'BRL' as const,
    status: 'paid' as const, occurredOn: '2026-12-20', receivableId: receivable.id, accountId: 'account-demo',
  })
  await repository.recordReceivableCollection(collection('collection-partial-demo', 4_000))
  await assert.rejects(() => repository.recordReceivableCollection(collection('collection-partial-demo', 4_000)), /movement ID already exists/)
  assert.equal((await repository.listReceivables())[0].status, 'confirmed')
  await repository.recordReceivableCollection(collection('collection-final-demo', 6_000))
  const reopened = new LocalFinancialRepository(storage)
  assert.equal((await reopened.listReceivables())[0].status, 'paid')
  assert.equal((await reopened.listReceivableCollections(receivable.id)).length, 2)
  const summary = summarizeLedgerByStatus(await reopened.listLedgerEntries())
  assert.equal(summary.income.paid, cents(0))
  assert.equal(summary.receivableCollections.paid, cents(10_000))
  await assert.rejects(
    () => reopened.recordReceivableCollection(collection('collection-over-demo', 1)),
    /must remain open/,
  )
})

test('accepts equal partial receivable collections with distinct movement IDs', async () => {
  const repository = new LocalFinancialRepository(new MemoryStorage())
  await repository.createCreditCard(makeCard())
  const bundle = await repository.registerCardPurchase(makePurchase('purchase-equal-receipts-demo'), {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00Z',
  })
  const receivable = bundle.receivables[0]
  const collection = (id: string) => ({
    id, userId: receivable.userId, kind: 'receivable_collection' as const, receivableId: receivable.id,
    accountId: 'account-demo', description: 'Parcela de reembolso ficticia', amountCents: cents(1_000),
    currency: 'BRL' as const, status: 'paid' as const, occurredOn: '2026-12-20',
  })
  await repository.recordReceivableCollection(collection('equal-receipt-a'))
  await repository.recordReceivableCollection(collection('equal-receipt-b'))
  assert.equal((await repository.listReceivableCollections(receivable.id)).length, 2)
  assert.equal((await repository.listReceivables())[0].status, 'confirmed')
})

test('updates an expected receivable collection to received without duplicating cash movement', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalFinancialRepository(storage)
  await repository.createCreditCard(makeCard())
  const bundle = await repository.registerCardPurchase(makePurchase('purchase-collection-state-demo'), {
    asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00Z',
  })
  const receivable = bundle.receivables[0]
  const expected = {
    id: 'expected-collection-demo', userId: receivable.userId, kind: 'receivable_collection' as const,
    description: 'Reembolso esperado fictício', amountCents: cents(10_000), currency: 'BRL' as const,
    status: 'forecast' as const, occurredOn: '2026-12-20', receivableId: receivable.id, accountId: 'account-demo',
  }
  await repository.recordReceivableCollection(expected)
  await repository.updateReceivableCollection({ ...expected, status: 'paid', description: 'Reembolso recebido fictício' })
  const reopened = new LocalFinancialRepository(storage)
  assert.equal((await reopened.listReceivableCollections(receivable.id)).length, 1)
  assert.equal((await reopened.listReceivables())[0].status, 'paid')
  const summary = summarizeLedgerByStatus(await reopened.listLedgerEntries())
  assert.equal(summary.receivableCollections.paid, cents(10_000))
  assert.equal(summary.income.paid, cents(0))
})

test('allows metadata and forecast-to-confirmed purchase updates but rejects financial-term edits', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalFinancialRepository(storage)
  await repository.createCreditCard(makeCard())
  const purchase = { ...makePurchase('purchase-edit-demo'), status: 'forecast' as const }
  await repository.registerCardPurchase(purchase, { asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00Z' })
  const updated = { ...purchase, description: 'Descrição atualizada fictícia', status: 'confirmed' as const }
  await repository.updateCardPurchase(updated, { asOf: '2026-12-15' })
  assert.equal((await repository.list())[0].entry.status, 'confirmed')
  await assert.rejects(
    () => repository.updateCardPurchase({ ...updated, amountCents: cents(31_000) }, { asOf: '2026-12-15' }),
    /are immutable/,
  )
})

test('cancels a purchase, its installments and remaining receivable while preserving collection history', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalFinancialRepository(storage)
  await repository.createCreditCard(makeCard())
  const purchase = makePurchase('purchase-cancel-demo')
  const bundle = await repository.registerCardPurchase(purchase, { asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00Z' })
  const receivable = bundle.receivables[0]
  await repository.recordReceivableCollection({
    id: 'collection-before-cancel', userId: receivable.userId, kind: 'receivable_collection',
    description: 'Recebimento parcial fictício', amountCents: cents(2_000), currency: 'BRL',
    status: 'paid', occurredOn: '2026-12-15', receivableId: receivable.id, accountId: 'account-demo',
  })
  await repository.cancelCardPurchase(purchase.id, '2026-12-16')
  const reopened = new LocalFinancialRepository(storage)
  assert.equal((await reopened.listCardPurchases())[0].status, 'cancelled')
  assert.ok((await reopened.listCardStatements()).every((statement) => statement.status === 'cancelled'))
  assert.ok((await reopened.list()).every((item) => item.entry.status === 'cancelled'))
  assert.equal((await reopened.listReceivables())[0].status, 'cancelled')
  assert.equal((await reopened.listReceivableCollections(receivable.id)).length, 1)
  assert.equal(summarizeLedgerByStatus(await reopened.listLedgerEntries()).expenses.confirmed, cents(0))
  const saved = JSON.parse(storage.getItem('meu-financeiro:financial-data:v3')!)
  assert.ok(saved.auditLog.some((event: { action: string }) => event.action === 'cancelled'))
})

test('rejects cancelling a purchase when a linked statement has an active payment', async () => {
  const repository = new LocalFinancialRepository(new MemoryStorage())
  await repository.createCreditCard(makeCard())
  const purchase = makePurchase('purchase-cancel-payment-demo')
  const bundle = await repository.registerCardPurchase(purchase, { asOf: '2026-12-14', recordedAt: '2026-12-14T12:00:00Z' })
  await repository.recordCardStatementPayment(makePayment(bundle.statements[0].id, 'active-payment-demo', 5_000, 'confirmed'))
  await assert.rejects(() => repository.cancelCardPurchase(purchase.id, '2026-12-16'), /active payment/)
  assert.equal((await repository.listCardPurchases())[0].status, 'confirmed')
})

test('rejects snapshots with broken references without overwriting their bytes', async () => {
  const storage = new MemoryStorage()
  const snapshot = {
    version: 3, auditLog: [], transactions: [], ledgerMovements: [], creditCards: [],
    cardPurchases: [], cardStatements: [{ id: 'orphan', cardId: 'missing-card' }], receivables: [],
    recurringExpenses: [], recurringOccurrences: [],
  }
  const raw = JSON.stringify(snapshot)
  storage.setItem('meu-financeiro:financial-data:v3', raw)
  await assert.rejects(() => new LocalFinancialRepository(storage).listCardStatements(), /incompatíveis/)
  assert.equal(storage.getItem('meu-financeiro:financial-data:v3'), raw)
})

test('detects a stale snapshot visible before commit without overwriting the newer value', async () => {
  const storage = new RacingStorage()
  const repository = new LocalFinancialRepository(storage)
  await assert.rejects(() => repository.createCreditCard({ ...makeCard(), id: 'local-card-demo' }), /changed since reading|mudou desde a leitura/)
  assert.deepEqual((await new LocalFinancialRepository(storage).listCreditCards()).map((card) => card.id), ['external-card-demo'])
})

test('card overview separates issuer total, personal responsibility, third-party receivables and future months', () => {
  const card = makeCard()
  const purchase = { ...makePurchase('purchase-view-demo'), personLabels: { [familyOwner.personId]: 'Pessoa fictícia' } }
  const installments = (requireInstallments(purchase, card))
  const statements = (requireStatements(card, installments))
  const month = summarizeCardMonth({ year: 2026, month: 12 }, statements, installments, [])
  assert.equal(month.issuerTotalCents, cents(10_000))
  assert.equal(month.commitmentCents, cents(10_000))
  assert.equal(month.personalCents + month.thirdPartyCents, month.issuerTotalCents)
  assert.deepEqual(buildFutureCommitments({ year: 2026, month: 12 }, 3, statements, installments, [])
    .map((item) => item.commitmentCents), [cents(10_000), cents(10_000), cents(10_000)])
  const rows = buildCardStatementViews([card], statements, installments, [])
  assert.equal(rows[0].responsibility.totalDueToIssuerCents, rows[0].balance.totalCents)
  assert.equal(rows[0].installments[0].purchaseId, purchase.id)
})

test('receivable view resolves stored people labels and delegates outstanding balance to domain', () => {
  const purchase = { ...makePurchase('purchase-person-view-demo'), personLabels: { [familyOwner.personId]: 'Pessoa fictícia' } }
  const receivable = {
    id: 'receivable-person-view-demo', userId: purchase.userId, personId: familyOwner.personId,
    sourcePurchaseId: purchase.id, amountCents: cents(4_000), status: 'confirmed' as const,
  }
  const rows = buildReceivableViews([receivable], [purchase], [], [])
  assert.equal(rows[0].personName, 'Pessoa fictícia')
  assert.equal(rows[0].outstandingCents, cents(4_000))
})


function requireInstallments(purchase: CardPurchase, card: CreditCard) {
  return createInstallmentSchedule(purchase, card)
}

function requireStatements(card: CreditCard, installments: CardInstallment[]) {
  return buildCardStatements(card, installments, '2026-12-14')
}
