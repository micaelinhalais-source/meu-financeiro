import { positiveCents } from './money.ts'
import { validateResponsibilityAllocations } from './responsibility.ts'
import type { ExpenseEntry, IncomeEntry } from './types.ts'

export function createExpenseEntry(input: Omit<ExpenseEntry, 'kind'>): ExpenseEntry {
  positiveCents(input.amountCents)
  if (!input.id.trim() || !input.userId.trim() || !input.description.trim()) {
    throw new TypeError('Expense ID, user ID, and description are required.')
  }
  validateResponsibilityAllocations(input.amountCents, input.allocations)
  return { ...input, kind: 'expense' }
}

export function createIncomeEntry(input: Omit<IncomeEntry, 'kind'>): IncomeEntry {
  positiveCents(input.amountCents)
  if (!input.id.trim() || !input.userId.trim() || !input.description.trim()) {
    throw new TypeError('Income ID, user ID, and description are required.')
  }
  return { ...input, kind: 'income' }
}
