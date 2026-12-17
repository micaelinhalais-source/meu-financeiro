import { cents, positiveCents, sumCents, type MoneyCents } from './money.ts'
import { addMonths, daysInMonth, getCardCycleDates, getFirstBillingMonth, validateCreditCard } from './installments.ts'
import type {
  CardInstallment,
  CardPurchase,
  CardStatement,
  CardStatementBalance,
  CardStatementPayment,
  CardStatementResponsibility,
  CreditCard,
  ExpenseEntry,
  Receivable,
  YearMonth,
} from './types.ts'
import { validateResponsibilityAllocations } from './responsibility.ts'

function sameMonth(left: YearMonth, right: YearMonth) {
  return left.year === right.year && left.month === right.month
}

function monthKey(month: YearMonth) {
  return `${month.year}-${String(month.month).padStart(2, '0')}`
}

function uniqueById<T extends { id: string }>(items: readonly T[], label: string) {
  const result = new Map<string, T>()
  for (const item of items) {
    if (result.has(item.id)) throw new RangeError(`${label} IDs must be unique.`)
    result.set(item.id, item)
  }
  return result
}

function assertDate(value: string, label: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new RangeError(`${label} must use YYYY-MM-DD format.`)
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (day < 1 || day > daysInMonth({ year, month })) throw new RangeError(`${label} must be a valid calendar date.`)
}

function addDays(date: string, amount: number) {
  const [year, month, day] = date.split('-').map(Number)
  const next = new Date(Date.UTC(year, month - 1, day + amount))
  return `${String(next.getUTCFullYear()).padStart(4, '0')}-${String(next.getUTCMonth() + 1).padStart(2, '0')}-${String(next.getUTCDate()).padStart(2, '0')}`
}

function cycleStatus(card: CreditCard, billingMonth: YearMonth, asOf: string): CardStatement['status'] {
  assertDate(asOf, 'As-of date')
  const previousMonth = addMonths(billingMonth, -1)
  const cycleStartsOn = addDays(getCardCycleDates(card, previousMonth).closingOn, 1)
  const { closingOn } = getCardCycleDates(card, billingMonth)
  if (asOf < cycleStartsOn) return 'forecast'
  if (asOf <= closingOn) return 'open'
  return 'closed'
}

export function getCardStatementId(cardId: string, billingMonth: YearMonth) {
  if (!cardId.trim()) throw new TypeError('Card ID is required to identify a statement.')
  daysInMonth(billingMonth)
  return `statement:${cardId}:${monthKey(billingMonth)}`
}

/** Returns the active billing cycle; on closing day, the current cycle closes at end of day. */
export function getCurrentCardStatementId(card: CreditCard, asOf: string) {
  return getCardStatementId(card.id, getFirstBillingMonth(asOf, card))
}

/** Groups generated installment expenses into one statement per card and billing competence. */
export function buildCardStatements(
  card: CreditCard,
  installments: readonly CardInstallment[],
  asOf: string,
  existingStatements: readonly CardStatement[] = [],
): CardStatement[] {
  validateCreditCard(card)
  assertDate(asOf, 'As-of date')
  const installmentMap = uniqueById(installments, 'Installment')
  const priorByMonth = new Map<string, CardStatement>()
  for (const statement of existingStatements) {
    if (statement.cardId !== card.id) throw new RangeError('Existing statements must belong to the supplied card.')
    const key = monthKey(statement.billingMonth)
    if (priorByMonth.has(key)) throw new RangeError('A card can have only one statement per billing month.')
    priorByMonth.set(key, statement)
  }

  const grouped = new Map<string, CardInstallment[]>()
  const purchaseSequences = new Set<string>()
  for (const installment of installmentMap.values()) {
    if (installment.cardId !== card.id || installment.userId !== card.userId) {
      throw new RangeError('Statement installments must belong to the supplied card and user.')
    }
    daysInMonth(installment.billingMonth)
    positiveCents(installment.amountCents)
    validateResponsibilityAllocations(installment.amountCents, installment.allocations)
    const purchaseSequence = `${installment.purchaseId}:${installment.sequence}`
    if (purchaseSequences.has(purchaseSequence)) throw new RangeError('A purchase installment sequence cannot be duplicated.')
    purchaseSequences.add(purchaseSequence)
    const key = monthKey(installment.billingMonth)
    const current = grouped.get(key) ?? []
    current.push(installment)
    grouped.set(key, current)
  }

  const activeMonths = [...grouped.entries()]
    .filter(([, items]) => items.some((item) => item.status !== 'cancelled'))
    .map(([key]) => key)
  const allMonths = new Set([...activeMonths, ...priorByMonth.keys()])
  return [...allMonths].sort().map((key) => {
    const [year, month] = key.split('-').map(Number)
    const billingMonth = { year, month }
    const prior = priorByMonth.get(key)
    const monthInstallments = grouped.get(key) ?? []
    const activeInstallments = monthInstallments.filter((item) => item.status !== 'cancelled')
    const priorAdditionalIds = prior?.additionalExpenseEntryIds ?? []
    const dates = getCardCycleDates(card, billingMonth)
    const noActiveLinesAfterCancellation = monthInstallments.length > 0 &&
      activeInstallments.length === 0 && priorAdditionalIds.length === 0
    const status = prior?.status === 'cancelled' || noActiveLinesAfterCancellation
      ? 'cancelled'
      : cycleStatus(card, billingMonth, asOf)

    if (status === 'cancelled' && activeInstallments.length > 0) {
      throw new RangeError('A cancelled statement cannot retain active installment or expense references.')
    }

    return {
      id: prior?.id ?? getCardStatementId(card.id, billingMonth),
      cardId: card.id,
      billingMonth,
      closingOn: dates.closingOn,
      dueOn: dates.dueOn,
      // Keep cancelled installment IDs attached to their competence so the
      // ledger history remains traceable; totals exclude cancelled entries.
      installmentIds: prior?.status === 'cancelled'
        ? prior.installmentIds
        : monthInstallments.map((item) => item.id),
      additionalExpenseEntryIds: priorAdditionalIds,
      status,
    }
  })
}

export function calculateCardStatementTotalCents(
  statement: CardStatement,
  installments: readonly CardInstallment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
): MoneyCents {
  const installmentMap = uniqueById(installments, 'Installment')
  const additionalExpenseMap = uniqueById(additionalExpenses, 'Statement expense')
  const statementInstallmentIds = new Set<string>()
  const statementExpenseIds = new Set<string>()
  const amounts: MoneyCents[] = []

  for (const installmentId of statement.installmentIds) {
    if (statementInstallmentIds.has(installmentId)) throw new RangeError('An installment cannot appear twice on the same statement.')
    statementInstallmentIds.add(installmentId)
    const installment = installmentMap.get(installmentId)
    if (!installment) throw new RangeError(`Statement references missing installment: ${installmentId}.`)
    if (installment.cardId !== statement.cardId || !sameMonth(installment.billingMonth, statement.billingMonth)) {
      throw new RangeError('Statement installments must match the statement card and billing month.')
    }
    positiveCents(installment.amountCents)
    if (installment.status !== 'cancelled') amounts.push(installment.amountCents)
  }

  for (const expenseId of statement.additionalExpenseEntryIds) {
    if (statementExpenseIds.has(expenseId) || statementInstallmentIds.has(expenseId)) {
      throw new RangeError('A statement entry cannot be included more than once.')
    }
    statementExpenseIds.add(expenseId)
    const expense = additionalExpenseMap.get(expenseId)
    if (!expense) throw new RangeError(`Statement references missing expense: ${expenseId}.`)
    if (expense.accountId !== statement.cardId) throw new RangeError('Additional statement expenses must use the statement card account.')
    positiveCents(expense.amountCents)
    if (expense.status !== 'cancelled') amounts.push(expense.amountCents)
  }

  const total = sumCents(amounts)
  if (statement.status === 'cancelled' && total > 0) throw new RangeError('Cancelled statements cannot contain active expense entries.')
  return total
}

export function calculateCardStatementResponsibility(
  statement: CardStatement,
  installments: readonly CardInstallment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
): CardStatementResponsibility {
  const installmentMap = uniqueById(installments, 'Installment')
  const expenseMap = uniqueById(additionalExpenses, 'Statement expense')
  const lines: ExpenseEntry[] = []
  const included = new Set<string>()
  for (const id of statement.installmentIds) {
    if (included.has(id)) throw new RangeError('A statement line cannot be included more than once.')
    included.add(id)
    const item = installmentMap.get(id)
    if (!item || item.cardId !== statement.cardId || !sameMonth(item.billingMonth, statement.billingMonth)) {
      throw new RangeError('Statement installments must match the statement card and billing month.')
    }
    if (item.status !== 'cancelled') lines.push(item)
  }
  for (const id of statement.additionalExpenseEntryIds) {
    if (included.has(id)) throw new RangeError('A statement line cannot be included more than once.')
    included.add(id)
    const item = expenseMap.get(id)
    if (!item || item.accountId !== statement.cardId) throw new RangeError('Statement expenses must use the statement card.')
    if (item.status !== 'cancelled') lines.push(item)
  }

  let personal = 0n
  let thirdParty = 0n
  const byPerson = new Map<string, bigint>()
  for (const line of lines) {
    positiveCents(line.amountCents)
    validateResponsibilityAllocations(line.amountCents, line.allocations)
    for (const allocation of line.allocations) {
      if (allocation.owner.kind === 'self') personal += BigInt(allocation.amountCents)
      else {
        thirdParty += BigInt(allocation.amountCents)
        byPerson.set(allocation.owner.personId, (byPerson.get(allocation.owner.personId) ?? 0n) + BigInt(allocation.amountCents))
      }
    }
  }
  const totalDueToIssuerCents = calculateCardStatementTotalCents(statement, installments, additionalExpenses)
  const responsibilityTotal = personal + thirdParty
  if (responsibilityTotal !== BigInt(totalDueToIssuerCents)) {
    throw new RangeError('Statement responsibilities must equal the total due to the issuer.')
  }
  return {
    totalDueToIssuerCents,
    personalResponsibilityCents: cents(Number(personal)),
    thirdPartyReceivablesCents: cents(Number(thirdParty)),
    amountsByPerson: [...byPerson.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([personId, value]) => ({
      personId,
      amountCents: cents(Number(value)),
    })),
  }
}

export function calculateCardStatementBalance(
  statement: CardStatement,
  installments: readonly CardInstallment[],
  payments: readonly CardStatementPayment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
): CardStatementBalance {
  const totalCents = calculateCardStatementTotalCents(statement, installments, additionalExpenses)
  const relatedPayments = payments.filter((payment) => payment.statementId === statement.id)
  uniqueById(relatedPayments, 'Card payment')
  for (const payment of relatedPayments) {
    positiveCents(payment.amountCents)
    if (payment.cardId !== statement.cardId || payment.purpose !== 'card_statement_payment') {
      throw new RangeError('Card statement payments must reference the statement card and purpose.')
    }
    if (statement.status === 'cancelled' && payment.status !== 'cancelled') {
      throw new RangeError('Cancelled statements cannot have active payments.')
    }
  }
  const activePayments = relatedPayments.filter((payment) => payment.status !== 'cancelled')
  const totalCommittedPayments = sumCents(activePayments.map((payment) => payment.amountCents))
  if (totalCommittedPayments > totalCents) throw new RangeError('Active card statement payments cannot exceed the statement total.')

  const forecastPaymentsCents = sumCents(activePayments.filter((payment) => payment.status === 'forecast').map((payment) => payment.amountCents))
  const confirmedPaymentsCents = sumCents(activePayments.filter((payment) => payment.status === 'confirmed').map((payment) => payment.amountCents))
  const paidCents = sumCents(activePayments.filter((payment) => payment.status === 'paid').map((payment) => payment.amountCents))
  let status: CardStatementBalance['status'] = statement.status
  if (statement.status !== 'cancelled' && totalCents > 0) {
    if (paidCents === totalCents) status = 'paid'
    else if (paidCents > 0) status = 'partially_paid'
  }

  return {
    totalCents,
    forecastPaymentsCents,
    confirmedPaymentsCents,
    paidCents,
    outstandingCents: statement.status === 'cancelled' ? cents(0) : cents(totalCents - paidCents),
    status,
  }
}

export function summarizeCardStatements(
  statements: readonly CardStatement[],
  installments: readonly CardInstallment[],
  payments: readonly CardStatementPayment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
) {
  uniqueById(statements, 'Statement')
  uniqueById(installments, 'Installment')
  uniqueById(payments, 'Card payment')
  uniqueById(additionalExpenses, 'Statement expense')
  return statements.map((statement) => ({
    statement,
    balance: calculateCardStatementBalance(statement, installments, payments, additionalExpenses),
  }))
}

export function calculateMonthlyCardCommitmentCents(
  month: YearMonth,
  statements: readonly CardStatement[],
  installments: readonly CardInstallment[],
  payments: readonly CardStatementPayment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
): MoneyCents {
  daysInMonth(month)
  uniqueById(statements, 'Statement')
  uniqueById(installments, 'Installment')
  uniqueById(payments, 'Card payment')
  uniqueById(additionalExpenses, 'Statement expense')

  const allocatedInstallments = new Set<string>()
  const allocatedExpenses = new Set<string>()
  const commitments: MoneyCents[] = []
  for (const statement of statements) {
    for (const installmentId of statement.installmentIds) {
      if (allocatedInstallments.has(installmentId) || allocatedExpenses.has(installmentId)) {
        throw new RangeError('An installment can belong to only one card statement.')
      }
      allocatedInstallments.add(installmentId)
    }
    for (const expenseId of statement.additionalExpenseEntryIds) {
      if (allocatedExpenses.has(expenseId) || allocatedInstallments.has(expenseId)) {
        throw new RangeError('A statement expense can belong to only one statement.')
      }
      allocatedExpenses.add(expenseId)
    }
    const balance = calculateCardStatementBalance(statement, installments, payments, additionalExpenses)
    if (sameMonth(statement.billingMonth, month) && statement.status !== 'cancelled') commitments.push(balance.outstandingCents)
  }
  return sumCents(commitments)
}

export function createPurchaseReceivables(purchase: CardPurchase, dueOn?: string): Receivable[] {
  positiveCents(purchase.amountCents)
  validateResponsibilityAllocations(purchase.amountCents, purchase.allocations)
  if (dueOn) assertDate(dueOn, 'Receivable due date')
  return purchase.allocations.flatMap((allocation) => {
    if (allocation.owner.kind !== 'third_party') return []
    const receivable: Receivable = {
      id: `${purchase.id}:receivable:${encodeURIComponent(allocation.owner.personId)}`,
      userId: purchase.userId,
      personId: allocation.owner.personId,
      sourcePurchaseId: purchase.id,
      amountCents: allocation.amountCents,
      ...(dueOn ? { dueOn } : {}),
      status: purchase.status,
    }
    return [receivable]
  })
}
