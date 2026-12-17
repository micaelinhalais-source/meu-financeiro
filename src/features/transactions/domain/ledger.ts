import { cents, positiveCents, type MoneyCents } from './money.ts'
import { distributeResponsibility, validateResponsibilityAllocations } from './responsibility.ts'
import type {
  ExpenseEntry,
  ExpenseReversalEntry,
  FinancialStatus,
  LedgerEntry,
} from './types.ts'

type MutableStatusTotals = Record<FinancialStatus, bigint>

export interface StatusTotals {
  forecast: MoneyCents
  confirmed: MoneyCents
  paid: MoneyCents
}

export interface LedgerStatusSummary {
  expenses: StatusTotals
  income: StatusTotals
  transfers: StatusTotals
  receivableCollections: StatusTotals
}

function emptyStatusTotals(): MutableStatusTotals {
  return { forecast: 0n, confirmed: 0n, paid: 0n, cancelled: 0n }
}

function toStatusTotals(values: MutableStatusTotals): StatusTotals {
  return {
    forecast: cents(Number(values.forecast)),
    confirmed: cents(Number(values.confirmed)),
    paid: cents(Number(values.paid)),
  }
}

export function summarizeLedgerByStatus(entries: readonly LedgerEntry[]): LedgerStatusSummary {
  const entriesById = new Map<string, LedgerEntry>()
  for (const entry of entries) {
    positiveCents(entry.amountCents)
    if (entriesById.has(entry.id)) throw new RangeError('Ledger entry IDs must be unique.')
    entriesById.set(entry.id, entry)
    if (entry.kind === 'expense') {
      validateResponsibilityAllocations(entry.amountCents, entry.allocations)
    }
  }

  const reversedByOriginal = new Map<string, bigint>()
  const reversedAllocationsByOriginal = new Map<string, Map<string, bigint>>()
  for (const entry of entries) {
    if (entry.kind !== 'expense_reversal' || entry.status === 'cancelled') continue
    const original = entriesById.get(entry.reversesEntryId)
    if (!original || original.kind !== 'expense') {
      throw new RangeError('Expense reversals must reference an existing original expense.')
    }
    if (original.status === 'cancelled' || original.status !== entry.status) {
      throw new RangeError('Expense reversals must use the status of an active original expense.')
    }
    validateResponsibilityAllocations(entry.amountCents, entry.allocations)
    const reversed = (reversedByOriginal.get(original.id) ?? 0n) + BigInt(entry.amountCents)
    if (reversed > BigInt(original.amountCents)) {
      throw new RangeError('Expense reversals cannot exceed the original expense amount.')
    }
    reversedByOriginal.set(original.id, reversed)

    const allocationTotals = reversedAllocationsByOriginal.get(original.id) ?? new Map<string, bigint>()
    for (const allocation of entry.allocations) {
      const key = allocation.owner.kind === 'self' ? 'self' : `third_party:${allocation.owner.personId}`
      const originalAllocation = original.allocations.find((candidate) =>
        candidate.owner.kind === allocation.owner.kind &&
        (candidate.owner.kind === 'self' || (allocation.owner.kind === 'third_party' && candidate.owner.personId === allocation.owner.personId)),
      )
      if (!originalAllocation) throw new RangeError('Expense reversals must preserve the original responsibility owners.')
      const reversedOwnerAmount = (allocationTotals.get(key) ?? 0n) + BigInt(allocation.amountCents)
      if (reversedOwnerAmount > BigInt(originalAllocation.amountCents)) {
        throw new RangeError('Expense reversals cannot exceed an owner’s original responsibility.')
      }
      allocationTotals.set(key, reversedOwnerAmount)
    }
    reversedAllocationsByOriginal.set(original.id, allocationTotals)
  }

  const expenses = emptyStatusTotals()
  const income = emptyStatusTotals()
  const transfers = emptyStatusTotals()
  const receivableCollections = emptyStatusTotals()

  for (const entry of entries) {
    if (entry.status === 'cancelled') continue
    if (entry.kind === 'expense') expenses[entry.status] += BigInt(entry.amountCents)
    else if (entry.kind === 'expense_reversal') expenses[entry.status] -= BigInt(entry.amountCents)
    else if (entry.kind === 'income') income[entry.status] += BigInt(entry.amountCents)
    else if (entry.kind === 'transfer') transfers[entry.status] += BigInt(entry.amountCents)
    else if (entry.kind === 'receivable_collection') receivableCollections[entry.status] += BigInt(entry.amountCents)
  }

  for (const status of ['forecast', 'confirmed', 'paid'] as const) {
    if (expenses[status] < 0n) throw new RangeError('Expense reversals cannot exceed expenses in the same status.')
  }

  return {
    expenses: toStatusTotals(expenses),
    income: toStatusTotals(income),
    transfers: toStatusTotals(transfers),
    receivableCollections: toStatusTotals(receivableCollections),
  }
}

export function createExpenseReversal(
  original: ExpenseEntry,
  amountCents: MoneyCents,
  reversalId: string,
  occurredOn: string,
  ledgerHistory: readonly LedgerEntry[],
): ExpenseReversalEntry {
  positiveCents(amountCents)
  if (!reversalId.trim() || reversalId === original.id) throw new TypeError('A unique reversal ID is required.')
  if (original.status !== 'confirmed' && original.status !== 'paid') {
    throw new RangeError('Only confirmed or paid expenses can be reversed.')
  }
  validateResponsibilityAllocations(original.amountCents, original.allocations)

  const historyOriginal = ledgerHistory.find((entry) => entry.id === original.id)
  if (!historyOriginal || historyOriginal.kind !== 'expense') {
    throw new RangeError('Complete ledger history must include the original expense before creating a reversal.')
  }
  const priorReversals = ledgerHistory.filter((entry): entry is ExpenseReversalEntry =>
    entry.kind === 'expense_reversal' && entry.reversesEntryId === original.id,
  )

  const priorIds = new Set<string>()
  for (const reversal of priorReversals) {
    if (priorIds.has(reversal.id)) throw new RangeError('Prior reversal IDs must be unique.')
    priorIds.add(reversal.id)
    if (reversal.reversesEntryId !== original.id || reversal.status === 'cancelled') continue
    if (reversal.status !== original.status) throw new RangeError('Prior reversals must use the original expense status.')
    validateResponsibilityAllocations(reversal.amountCents, reversal.allocations)
  }
  if (priorIds.has(reversalId)) throw new RangeError('Reversal ID must be unique.')
  const existingReversals = priorReversals.filter((reversal) => reversal.reversesEntryId === original.id)
  let existingAmount = cents(0)
  const reversedByOwner = new Map<string, number>()
  for (const reversal of existingReversals.filter((item) => item.status !== 'cancelled')) {
    if (reversal.status !== original.status) throw new RangeError('Prior reversals must use the original expense status.')
    validateResponsibilityAllocations(reversal.amountCents, reversal.allocations)
    existingAmount = cents(existingAmount + reversal.amountCents)
    for (const allocation of reversal.allocations) {
      const key = allocation.owner.kind === 'self' ? 'self' : `third_party:${allocation.owner.personId}`
      const originalAllocation = original.allocations.find((candidate) =>
        candidate.owner.kind === allocation.owner.kind &&
        (candidate.owner.kind === 'self' || (allocation.owner.kind === 'third_party' && candidate.owner.personId === allocation.owner.personId)),
      )
      if (!originalAllocation) throw new RangeError('Prior reversals must preserve original responsibility owners.')
      const nextTotal = (reversedByOwner.get(key) ?? 0) + allocation.amountCents
      if (nextTotal > originalAllocation.amountCents) throw new RangeError('Prior reversals exceed an owner’s original responsibility.')
      reversedByOwner.set(key, nextTotal)
    }
  }
  const remainingAmount = cents(original.amountCents - existingAmount)
  if (amountCents > remainingAmount) throw new RangeError('Total reversals cannot exceed the original expense amount.')

  const remainingOwners = original.allocations.map((allocation) => ({
    owner: allocation.owner,
    remaining: allocation.amountCents - (reversedByOwner.get(allocation.owner.kind === 'self' ? 'self' : `third_party:${allocation.owner.personId}`) ?? 0),
  })).filter((allocation) => allocation.remaining > 0)
  const allocations = distributeResponsibility(amountCents, remainingOwners.map((allocation) => ({
    owner: allocation.owner,
    weight: allocation.remaining,
  })))
  for (const allocation of allocations) {
    const remaining = remainingOwners.find((candidate) => candidate.owner.kind === allocation.owner.kind &&
      (candidate.owner.kind === 'self' || (allocation.owner.kind === 'third_party' && candidate.owner.personId === allocation.owner.personId)))
    if (!remaining || allocation.amountCents > remaining.remaining) {
      throw new RangeError('The reversal cannot exceed an owner’s remaining responsibility.')
    }
  }

  const reversal: ExpenseReversalEntry = {
    id: reversalId,
    userId: original.userId,
    kind: 'expense_reversal',
    description: `Estorno: ${original.description}`,
    amountCents,
    currency: original.currency,
    status: original.status,
    occurredOn,
    categoryId: original.categoryId,
    source: { kind: 'refund', id: original.id },
    reversesEntryId: original.id,
    allocations,
  }

  return reversal
}
