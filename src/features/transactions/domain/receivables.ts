import { cents, positiveCents, sumCents, type MoneyCents } from './money.ts'
import { validateResponsibilityAllocations } from './responsibility.ts'
import type { CardPurchase, ExpenseEntry, Receivable, ReceivableSettlement } from './types.ts'

function assertDate(value: string, label: string): void {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new RangeError(`${label} must use YYYY-MM-DD format.`)
  const [, year, month, day] = match.map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new RangeError(`${label} must be a valid calendar date.`)
  }
}

export interface ReceivableBalance {
  amountCents: MoneyCents
  receivedCents: MoneyCents
  expectedCents: MoneyCents
  outstandingCents: MoneyCents
  cancelledCents: MoneyCents
}

/** Creates one receivable per third-party owner of a canonical expense. */
export function createExpenseReceivables(source: ExpenseEntry, dueOn?: string): Receivable[] {
  positiveCents(source.amountCents)
  validateResponsibilityAllocations(source.amountCents, source.allocations)
  if (dueOn) assertDate(dueOn, 'Receivable due date')
  return source.allocations.flatMap((allocation) => allocation.owner.kind === 'third_party'
    ? [{
        id: `${source.id}:receivable:${encodeURIComponent(allocation.owner.personId)}`,
        userId: source.userId,
        personId: allocation.owner.personId,
        sourceEntryId: source.id,
        amountCents: allocation.amountCents,
        ...(dueOn ? { dueOn } : {}),
        status: 'confirmed' as const,
      }]
    : [],
  )
}

export function validateReceivableSource(
  receivable: Receivable,
  source: ExpenseEntry | CardPurchase,
  sourceReceivables: readonly Receivable[],
): void {
  positiveCents(receivable.amountCents)
  if (!receivable.id.trim() || !receivable.personId.trim()) throw new TypeError('Receivable ID and person ID are required.')
  const purchaseSource = 'purchasedOn' in source
  const hasExactlyOneSource = Boolean(receivable.sourcePurchaseId) !== Boolean(receivable.sourceEntryId)
  const referencesSource = purchaseSource
    ? receivable.sourcePurchaseId === source.id && receivable.sourceEntryId === undefined
    : receivable.sourceEntryId === source.id && receivable.sourcePurchaseId === undefined
  if (!hasExactlyOneSource || !referencesSource || source.userId !== receivable.userId) {
    throw new RangeError('Receivable must reference exactly one matching purchase or expense from the same user.')
  }
  if (source.status === 'cancelled' && receivable.status !== 'cancelled') {
    throw new RangeError('A cancelled source cannot support an active receivable.')
  }
  validateResponsibilityAllocations(source.amountCents, source.allocations)
  const responsibility = source.allocations.find((allocation) =>
    allocation.owner.kind === 'third_party' && allocation.owner.personId === receivable.personId,
  )
  if (!responsibility) throw new RangeError('Receivable must match a third-party responsibility in its source.')
  const receivableIds = new Set<string>()
  let amountForPerson = 0n
  for (const candidate of sourceReceivables) {
    positiveCents(candidate.amountCents)
    if (receivableIds.has(candidate.id)) throw new RangeError('Source receivable IDs must be unique.')
    receivableIds.add(candidate.id)
    const candidateMatchesSource = purchaseSource
      ? candidate.sourcePurchaseId === source.id && candidate.sourceEntryId === undefined
      : candidate.sourceEntryId === source.id && candidate.sourcePurchaseId === undefined
    if (candidateMatchesSource && candidate.personId === receivable.personId) {
      if (candidate.userId !== receivable.userId) throw new RangeError('Receivables for a source expense must belong to the same user.')
      amountForPerson += BigInt(candidate.amountCents)
    }
  }
  if (!receivableIds.has(receivable.id) || amountForPerson > BigInt(responsibility.amountCents)) {
    throw new RangeError('Receivable totals cannot exceed the person’s responsibility in the source.')
  }
}

export function calculateReceivableBalance(
  receivable: Receivable,
  source: ExpenseEntry | CardPurchase,
  sourceReceivables: readonly Receivable[],
  settlements: readonly ReceivableSettlement[],
): ReceivableBalance {
  validateReceivableSource(receivable, source, sourceReceivables)
  const settlementIds = new Set<string>()
  const relatedSettlements = settlements.filter((settlement) => settlement.receivableId === receivable.id)

  for (const settlement of relatedSettlements) {
    positiveCents(settlement.amountCents)
    if (settlementIds.has(settlement.id)) throw new RangeError('Receivable settlement IDs must be unique.')
    settlementIds.add(settlement.id)
    if (settlement.userId !== receivable.userId || settlement.kind !== 'receivable_collection') {
      throw new RangeError('Receivable settlements must be cash collection ledger entries for the same user.')
    }
  }

  const activeSettlements = relatedSettlements.filter((settlement) => settlement.status !== 'cancelled')
  const receivedCents = sumCents(activeSettlements
    .filter((settlement) => settlement.status === 'paid')
    .map((settlement) => settlement.amountCents))
  const expectedCents = receivable.status === 'cancelled' ? cents(0) : sumCents(activeSettlements
    .filter((settlement) => settlement.status === 'forecast' || settlement.status === 'confirmed')
    .map((settlement) => settlement.amountCents))

  if (sumCents([receivedCents, expectedCents]) > receivable.amountCents) {
    throw new RangeError('Receivable settlements and expected payments cannot exceed the receivable amount.')
  }
  if (receivable.status === 'paid' && receivedCents !== receivable.amountCents) {
    throw new RangeError('A paid receivable must be fully received.')
  }
  if (receivable.status !== 'cancelled' && receivedCents === receivable.amountCents && receivable.status !== 'paid') {
    throw new RangeError('A fully received receivable must use the paid status.')
  }

  const outstandingCents = receivable.status === 'cancelled'
    ? cents(0)
    : cents(receivable.amountCents - receivedCents)
  return {
    amountCents: receivable.amountCents,
    receivedCents,
    expectedCents,
    outstandingCents,
    cancelledCents: receivable.status === 'cancelled' ? cents(receivable.amountCents - receivedCents) : cents(0),
  }
}
