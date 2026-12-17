import { createExpenseEntry, createIncomeEntry, summarizeLedgerByStatus, type CardInstallment, type ExpenseEntry, type ExpenseReversalEntry, type FinancialStatus, type IncomeEntry, type LedgerEntry, type ResponsibilityAllocation } from '../domain/index.ts'
import type { MoneyCents } from '../domain/money.ts'
import type { Currency } from '../domain/types.ts'

export type PaymentMethod = 'cash' | 'debit' | 'pix' | 'transfer' | 'credit_card' | 'refund'
export type TransactionEntry = ExpenseEntry | IncomeEntry | ExpenseReversalEntry | CardInstallment
export type TransactionStatusFilter = FinancialStatus | 'reversed' | 'all'

export interface TransactionRecord {
  id: string
  origin: 'user' | 'card'
  entry: TransactionEntry
  paymentMethod: PaymentMethod
  accountLabel?: string
  personLabels?: Record<string, string>
  createdAt: string
}

export interface CreateTransactionInput {
  id: string
  userId: string
  kind: 'expense' | 'income'
  description: string
  amountCents: MoneyCents
  currency: Currency
  status: FinancialStatus
  occurredOn: string
  categoryId: string
  allocations?: ResponsibilityAllocation[]
  paymentMethod: Exclude<PaymentMethod, 'refund'>
  accountLabel?: string
  personLabels?: Record<string, string>
  createdAt: string
}

function assertDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new RangeError('A data deve ser válida no formato YYYY-MM-DD.')
  const [, year, month, day] = match.map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new RangeError('Informe uma data válida.')
  }
}

export function createTransactionRecord(input: CreateTransactionInput): TransactionRecord {
  if (input.paymentMethod === 'credit_card') {
    throw new RangeError('Compras no cartão de crédito serão registradas em um fluxo específico.')
  }
  if (!input.categoryId.trim()) throw new TypeError('Selecione uma categoria.')
  assertDate(input.occurredOn)

  const base = {
    id: input.id,
    userId: input.userId,
    description: input.description.trim(),
    amountCents: input.amountCents,
    currency: input.currency,
    status: input.status,
    occurredOn: input.occurredOn,
    categoryId: input.categoryId,
    source: { kind: 'manual' as const, id: input.id },
  }
  const entry = input.kind === 'expense'
    ? createExpenseEntry({ ...base, allocations: input.allocations ?? [] })
    : createIncomeEntry(base)

  return {
    id: entry.id,
    origin: 'user',
    entry,
    paymentMethod: input.paymentMethod,
    ...(input.accountLabel?.trim() ? { accountLabel: input.accountLabel.trim() } : {}),
    ...(input.personLabels && Object.keys(input.personLabels).length ? { personLabels: input.personLabels } : {}),
    createdAt: input.createdAt,
  }
}

export interface TransactionFilters {
  month: string
  categoryId: string
  kind: 'all' | 'expense' | 'income'
  status: TransactionStatusFilter
}

export function getReversedEntryIds(entries: readonly LedgerEntry[]): Set<string> {
  return new Set(entries.filter((entry): entry is ExpenseReversalEntry => entry.kind === 'expense_reversal' && entry.status !== 'cancelled')
    .map((entry) => entry.reversesEntryId))
}

export function filterTransactions(
  records: readonly TransactionRecord[],
  filters: TransactionFilters,
): TransactionRecord[] {
  const entries = records.map((record) => record.entry)
  const reversedIds = getReversedEntryIds(entries)
  return records.filter(({ entry }) => {
    if (filters.month && entry.occurredOn.slice(0, 7) !== filters.month) return false
    if (filters.categoryId && entry.categoryId !== filters.categoryId) return false
    if (filters.kind !== 'all' && (entry.kind === 'income' ? 'income' : 'expense') !== filters.kind) return false
    if (filters.status === 'all') return true
    if (filters.status === 'reversed') {
      return (entry.kind === 'expense_reversal' && entry.status !== 'cancelled') || reversedIds.has(entry.id)
    }
    if (entry.kind === 'expense_reversal') return filters.status === 'cancelled' && entry.status === 'cancelled'
    return entry.status === filters.status
  })
}

export function getDisplayStatus(record: TransactionRecord, records: readonly TransactionRecord[]): {
  label: string
  filter: TransactionStatusFilter
} {
  const { entry } = record
  if (entry.kind === 'expense_reversal') {
    return entry.status === 'cancelled'
      ? { label: 'Cancelado', filter: 'cancelled' }
      : { label: 'Estorno', filter: 'reversed' }
  }
  if (entry.kind === 'expense') {
    const reversals = records.filter(({ entry: candidate }) =>
      candidate.kind === 'expense_reversal' && candidate.status !== 'cancelled' && candidate.reversesEntryId === entry.id,
    )
    const reversedAmount = reversals.reduce((total, item) => total + item.entry.amountCents, 0)
    if (reversedAmount >= entry.amountCents) return { label: 'Estornado', filter: 'reversed' }
    if (reversedAmount > 0) return { label: 'Estorno parcial', filter: 'reversed' }
  }
  const labels: Record<FinancialStatus, string> = {
    forecast: 'Previsto', confirmed: 'Confirmado', paid: 'Pago', cancelled: 'Cancelado',
  }
  return { label: labels[entry.status], filter: entry.status }
}

export function summarizeTransactions(records: readonly TransactionRecord[]) {
  const ledgerEntries = records.map(({ entry }) => entry)
  return summarizeLedger(ledgerEntries)
}

function summarizeLedger(entries: readonly LedgerEntry[]) {
  // Domain owns status aggregation and reversal integrity, so states are never added together here.
  return summarizeLedgerByStatus(entries)
}
