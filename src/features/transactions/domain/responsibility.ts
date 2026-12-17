import { cents, positiveCents, sumCents, type MoneyCents } from './money.ts'
import type { ResponsibilityAllocation, ResponsibilityOwner } from './types.ts'

function ownerKey(owner: ResponsibilityOwner) {
  if (owner.kind === 'self') return 'self'
  if (!owner.personId.trim()) throw new TypeError('Third-party allocations require a person ID.')
  return `third_party:${owner.personId}`
}

export function validateResponsibilityAllocations(
  totalCents: MoneyCents,
  allocations: readonly ResponsibilityAllocation[],
): void {
  positiveCents(totalCents)
  if (allocations.length === 0) throw new RangeError('At least one responsibility allocation is required.')

  const owners = new Set<string>()
  for (const allocation of allocations) {
    positiveCents(allocation.amountCents)
    const key = ownerKey(allocation.owner)
    if (owners.has(key)) throw new RangeError('Each owner can appear only once in a responsibility split.')
    owners.add(key)
  }

  if (sumCents(allocations.map((allocation) => allocation.amountCents)) !== totalCents) {
    throw new RangeError('Responsibility allocations must add up exactly to the original amount.')
  }
}

export function distributeResponsibility(
  totalCents: MoneyCents,
  shares: readonly { owner: ResponsibilityOwner; weight: number }[],
): ResponsibilityAllocation[] {
  positiveCents(totalCents)
  if (shares.length === 0) throw new RangeError('At least one responsibility share is required.')

  const owners = new Set<string>()
  let totalWeight = 0n
  for (const share of shares) {
    if (!Number.isSafeInteger(share.weight) || share.weight <= 0) {
      throw new RangeError('Responsibility weights must be positive safe integers.')
    }
    const key = ownerKey(share.owner)
    if (owners.has(key)) throw new RangeError('Each owner can appear only once in a responsibility split.')
    owners.add(key)
    totalWeight += BigInt(share.weight)
  }

  const portions = shares.map((share, index) => {
    const numerator = BigInt(totalCents) * BigInt(share.weight)
    return {
      index,
      owner: share.owner,
      amount: Number(numerator / totalWeight),
      remainder: numerator % totalWeight,
    }
  })
  const distributed = portions.reduce((sum, portion) => sum + portion.amount, 0)
  const centRemainder = Number(totalCents) - distributed
  const priority = [...portions].sort((left, right) => {
    const difference = right.remainder - left.remainder
    return difference === 0n ? left.index - right.index : difference > 0n ? 1 : -1
  })

  for (let index = 0; index < centRemainder; index += 1) {
    priority[index].amount += 1
  }

  const allocations = portions
    .map(({ owner, amount }) => ({ owner, amountCents: cents(amount) }))
    .filter((allocation) => allocation.amountCents > 0)
  validateResponsibilityAllocations(totalCents, allocations)
  return allocations
}

export interface ExpenseOwnershipRecord {
  amountCents: MoneyCents
  allocations: ResponsibilityAllocation[]
}

export interface ExpenseOwnershipSummary {
  personalCents: MoneyCents
  sharedGrossCents: MoneyCents
  thirdPartyOnlyCents: MoneyCents
  ownShareCents: MoneyCents
  thirdPartyShareCents: MoneyCents
}

export function classifyExpensesByResponsibility(
  expenses: readonly ExpenseOwnershipRecord[],
): ExpenseOwnershipSummary {
  const totals = {
    personalCents: 0n,
    sharedGrossCents: 0n,
    thirdPartyOnlyCents: 0n,
    ownShareCents: 0n,
    thirdPartyShareCents: 0n,
  }

  for (const expense of expenses) {
    validateResponsibilityAllocations(expense.amountCents, expense.allocations)
    const hasSelf = expense.allocations.some((allocation) => allocation.owner.kind === 'self')
    const hasThirdParty = expense.allocations.some((allocation) => allocation.owner.kind === 'third_party')

    if (hasSelf && hasThirdParty) totals.sharedGrossCents += BigInt(expense.amountCents)
    else if (hasSelf) totals.personalCents += BigInt(expense.amountCents)
    else totals.thirdPartyOnlyCents += BigInt(expense.amountCents)

    for (const allocation of expense.allocations) {
      if (allocation.owner.kind === 'self') totals.ownShareCents += BigInt(allocation.amountCents)
      else totals.thirdPartyShareCents += BigInt(allocation.amountCents)
    }
  }

  return {
    personalCents: cents(Number(totals.personalCents)),
    sharedGrossCents: cents(Number(totals.sharedGrossCents)),
    thirdPartyOnlyCents: cents(Number(totals.thirdPartyOnlyCents)),
    ownShareCents: cents(Number(totals.ownShareCents)),
    thirdPartyShareCents: cents(Number(totals.thirdPartyShareCents)),
  }
}
