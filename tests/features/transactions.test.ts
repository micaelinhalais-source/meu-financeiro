import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cents, type ResponsibilityAllocation } from '../../src/features/transactions/domain/index.ts'
import { parseBrlToCents } from '../../src/features/transactions/application/moneyInput.ts'
import { LocalStorageTransactionRepository, type KeyValueStorage } from '../../src/features/transactions/application/TransactionRepository.ts'
import { createTransactionRecord, filterTransactions, getDisplayStatus, summarizeTransactions, type TransactionRecord } from '../../src/features/transactions/application/transactionRecords.ts'

const selfAllocation = (amount: number): ResponsibilityAllocation[] => [
  { owner: { kind: 'self' }, amountCents: cents(amount) },
]

function makeRecord({
  id,
  amount = 10_000,
  kind = 'expense',
  status = 'paid',
  date = '2026-12-10',
  category = 'food',
}: {
  id: string
  amount?: number
  kind?: 'expense' | 'income'
  status?: 'forecast' | 'confirmed' | 'paid' | 'cancelled'
  date?: string
  category?: string
}): TransactionRecord {
  return createTransactionRecord({
    id,
    userId: 'user-local-test',
    kind,
    description: `Registro fictício ${id}`,
    amountCents: cents(amount),
    currency: 'BRL',
    status,
    occurredOn: date,
    categoryId: category,
    allocations: kind === 'expense' ? selfAllocation(amount) : undefined,
    paymentMethod: 'pix',
    createdAt: `${date}T12:00:00.000Z`,
  })
}

class MemoryStorage implements KeyValueStorage {
  private readonly values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

test('parses Brazilian currency input into exact integer cents', () => {
  assert.equal(parseBrlToCents('125,90'), cents(12_590))
  assert.equal(parseBrlToCents('1.234,5'), cents(123_450))
  assert.equal(parseBrlToCents('1234.56'), cents(123_456))
  assert.equal(parseBrlToCents('1.234'), cents(123_400))
  assert.throws(() => parseBrlToCents('12,345'), /até duas casas/)
  assert.throws(() => parseBrlToCents('0,00'), /greater than zero/)
  assert.equal(parseBrlToCents('0,00', { allowZero: true }), cents(0))
})

test('builds expenses with exact responsibility allocation and disallows credit-card shortcut', () => {
  const record = createTransactionRecord({
    id: 'shared-demo-test', userId: 'user-local-test', kind: 'expense', description: 'Despesa compartilhada de teste',
    amountCents: cents(10_001), currency: 'BRL', status: 'confirmed', occurredOn: '2026-12-10', categoryId: 'food',
    allocations: [
      { owner: { kind: 'self' }, amountCents: cents(6_000) },
      { owner: { kind: 'third_party', personId: 'person-demo' }, amountCents: cents(4_001) },
    ], personLabels: { 'person-demo': 'Pessoa de demonstração' }, paymentMethod: 'pix', createdAt: '2026-12-10T12:00:00.000Z',
  })
  assert.equal(record.entry.kind, 'expense')
  assert.equal(record.entry.allocations.reduce((sum, item) => sum + item.amountCents, 0), record.entry.amountCents)
  assert.equal(record.origin, 'user')
  assert.equal(record.personLabels?.['person-demo'], 'Pessoa de demonstração')
  assert.throws(() => createTransactionRecord({
    id: 'credit-card-shortcut', userId: 'user-local-test', kind: 'expense', description: 'Compra no cartão',
    amountCents: cents(1_000), currency: 'BRL', status: 'paid', occurredOn: '2026-12-10', categoryId: 'shopping',
    allocations: selfAllocation(1_000), paymentMethod: 'credit_card', createdAt: '2026-12-10T12:00:00.000Z',
  }), /fluxo específico/)
  assert.throws(() => createTransactionRecord({
    id: 'bad-date', userId: 'user-local-test', kind: 'income', description: 'Data inválida',
    amountCents: cents(1_000), currency: 'BRL', status: 'paid', occurredOn: '2026-02-30', categoryId: 'salary',
    paymentMethod: 'pix', createdAt: '2026-12-10T12:00:00.000Z',
  }), /data válida/)
})

test('filters local records by month, category, kind and financial status', () => {
  const records = [
    makeRecord({ id: 'dec-expense', amount: 2_000 }),
    makeRecord({ id: 'dec-income', kind: 'income', category: 'salary', amount: 30_000 }),
    makeRecord({ id: 'dec-forecast', status: 'forecast' }),
    makeRecord({ id: 'nov-expense', date: '2026-11-30' }),
  ]
  assert.deepEqual(filterTransactions(records, { month: '2026-12', categoryId: 'food', kind: 'expense', status: 'paid' }).map(({ id }) => id), ['dec-expense'])
  assert.deepEqual(filterTransactions(records, { month: '2026-12', categoryId: '', kind: 'all', status: 'forecast' }).map(({ id }) => id), ['dec-forecast'])
  assert.deepEqual(filterTransactions(records, { month: '2026-12', categoryId: '', kind: 'income', status: 'all' }).map(({ id }) => id), ['dec-income'])
})

test('keeps forecast, confirmed and paid sums in separate groups', () => {
  const records = [
    makeRecord({ id: 'expense-forecast', amount: 1_000, status: 'forecast' }),
    makeRecord({ id: 'expense-confirmed', amount: 2_000, status: 'confirmed' }),
    makeRecord({ id: 'expense-paid', amount: 3_000, status: 'paid' }),
    makeRecord({ id: 'expense-cancelled', amount: 9_000, status: 'cancelled' }),
    makeRecord({ id: 'income-paid', kind: 'income', amount: 5_000 }),
  ]
  const summary = summarizeTransactions(records)
  assert.deepEqual(summary.expenses, { forecast: cents(1_000), confirmed: cents(2_000), paid: cents(3_000) })
  assert.deepEqual(summary.income, { forecast: cents(0), confirmed: cents(0), paid: cents(5_000) })
  assert.equal(summary.expenses.forecast + summary.expenses.confirmed + summary.expenses.paid, 6_000)
})

test('local repository isolates user records, prevents duplicate IDs and updates statuses', async () => {
  const storage = new MemoryStorage()
  const repository = new LocalStorageTransactionRepository(storage)
  const record = makeRecord({ id: 'local-only-demo-test' })
  await repository.create(record)
  assert.deepEqual(await repository.list(), [record])
  await assert.rejects(() => repository.create(record), /identificador/)
  const cancelled: TransactionRecord = { ...record, entry: { ...record.entry, status: 'cancelled' } }
  await repository.update(cancelled)
  assert.equal((await repository.list())[0].entry.status, 'cancelled')
  await assert.rejects(() => repository.update({ ...record, id: 'unknown-id', entry: { ...record.entry, id: 'unknown-id' } }), /não existe/)
})

test('marks an original expense as reversed for the status filter', () => {
  const original = makeRecord({ id: 'expense-to-reverse', amount: 2_000 })
  const reversal: TransactionRecord = {
    id: 'refund-demo-test', origin: 'user',
    entry: {
      id: 'refund-demo-test', userId: 'user-local-test', kind: 'expense_reversal', description: 'Estorno de demonstração',
      amountCents: cents(1_000), currency: 'BRL', status: 'paid', occurredOn: '2026-12-11', reversesEntryId: original.id,
      allocations: selfAllocation(1_000),
    },
    paymentMethod: 'refund', createdAt: '2026-12-11T12:00:00.000Z',
  }
  assert.equal(getDisplayStatus(original, [original, reversal]).label, 'Estorno parcial')
  assert.deepEqual(filterTransactions([original, reversal], { month: '2026-12', categoryId: '', kind: 'all', status: 'reversed' }).map(({ id }) => id), [original.id, reversal.id])
  const cancelledReversal: TransactionRecord = {
    ...reversal, id: 'cancelled-refund-demo-test',
    entry: { ...reversal.entry, id: 'cancelled-refund-demo-test', status: 'cancelled' },
  }
  assert.equal(getDisplayStatus(cancelledReversal, [original, cancelledReversal]).label, 'Cancelado')
  assert.deepEqual(filterTransactions([original, cancelledReversal], { month: '2026-12', categoryId: '', kind: 'all', status: 'cancelled' }).map(({ id }) => id), [cancelledReversal.id])
})
