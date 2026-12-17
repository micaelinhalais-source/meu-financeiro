import {
  addMonths,
  calculateCardStatementBalance,
  calculateCardStatementResponsibility,
  calculateMonthlyCardCommitmentCents,
  calculateReceivableBalance,
  cents,
  sumCents,
  type CardInstallment,
  type CardPurchase,
  type CardStatement,
  type CardStatementPayment,
  type CardStatementResponsibility,
  type ExpenseEntry,
  type Receivable,
  type ReceivableCollectionEntry,
  type YearMonth,
} from '../../transactions/domain/index.ts'

export interface CardStatementView {
  statement: CardStatement
  cardName: string
  balance: ReturnType<typeof calculateCardStatementBalance>
  responsibility: CardStatementResponsibility
  installments: CardInstallment[]
}

export function buildCardStatementViews(
  cards: readonly { id: string; name: string }[],
  statements: readonly CardStatement[],
  installments: readonly CardInstallment[],
  payments: readonly CardStatementPayment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
): CardStatementView[] {
  return statements.map((statement) => {
    const card = cards.find((item) => item.id === statement.cardId)
    if (!card) throw new RangeError('A fatura não possui um cartão correspondente.')
    const statementInstallments = installments.filter((item) => item.cardId === statement.cardId)
    return {
      statement,
      cardName: card.name,
      balance: calculateCardStatementBalance(statement, statementInstallments, payments, additionalExpenses),
      responsibility: calculateCardStatementResponsibility(statement, statementInstallments, additionalExpenses),
      installments: statement.installmentIds.flatMap((id) => {
        const installment = installments.find((item) => item.id === id)
        return installment ? [installment] : []
      }),
    }
  })
}

export function summarizeCardMonth(
  month: YearMonth,
  statements: readonly CardStatement[],
  installments: readonly CardInstallment[],
  payments: readonly CardStatementPayment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
) {
  const activeStatements = statements.filter((item) =>
    item.status !== 'cancelled' && item.billingMonth.year === month.year && item.billingMonth.month === month.month,
  )
  const balances = activeStatements.map((statement) =>
    calculateCardStatementBalance(statement, installments, payments, additionalExpenses),
  )
  const responsibilities = activeStatements.map((statement) =>
    calculateCardStatementResponsibility(statement, installments, additionalExpenses),
  )
  return {
    commitmentCents: calculateMonthlyCardCommitmentCents(month, statements, installments, payments, additionalExpenses),
    issuerTotalCents: sumCents(balances.map((item) => item.totalCents)),
    paidCents: sumCents(balances.map((item) => item.paidCents)),
    personalCents: sumCents(responsibilities.map((item) => item.personalResponsibilityCents)),
    thirdPartyCents: sumCents(responsibilities.map((item) => item.thirdPartyReceivablesCents)),
  }
}

export function buildFutureCommitments(
  start: YearMonth,
  count: number,
  statements: readonly CardStatement[],
  installments: readonly CardInstallment[],
  payments: readonly CardStatementPayment[],
  additionalExpenses: readonly ExpenseEntry[] = [],
) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 24) throw new RangeError('A quantidade de competências deve estar entre 1 e 24.')
  return Array.from({ length: count }, (_, index) => {
    const month = addMonths(start, index)
    return {
      month,
      commitmentCents: calculateMonthlyCardCommitmentCents(month, statements, installments, payments, additionalExpenses),
    }
  })
}

export interface ReceivableView {
  receivable: Receivable
  personName: string
  sourceDescription: string
  receivedCents: number
  expectedCents: number
  outstandingCents: number
  cancelledCents: number
}

export function buildReceivableViews(
  receivables: readonly Receivable[],
  purchases: readonly CardPurchase[],
  expenses: readonly ExpenseEntry[],
  collections: readonly ReceivableCollectionEntry[],
): ReceivableView[] {
  return receivables.map((receivable) => {
    const purchase = receivable.sourcePurchaseId
      ? purchases.find((item) => item.id === receivable.sourcePurchaseId)
      : undefined
    const expense = receivable.sourceEntryId
      ? expenses.find((item) => item.id === receivable.sourceEntryId)
      : undefined
    const source = purchase ?? expense
    if (!source) throw new RangeError('O recebível não possui um lançamento de origem.')
    const balance = calculateReceivableBalance(
      receivable,
      source,
      receivables.filter((item) => item.sourcePurchaseId === receivable.sourcePurchaseId &&
        item.sourceEntryId === receivable.sourceEntryId),
      collections.filter((item) => item.receivableId === receivable.id),
    )
    const personName = purchase?.personLabels?.[receivable.personId] ?? receivable.personId
    return {
      receivable,
      personName,
      sourceDescription: source.description,
      receivedCents: balance.receivedCents,
      expectedCents: balance.expectedCents,
      outstandingCents: balance.outstandingCents,
      cancelledCents: balance.cancelledCents,
    }
  })
}

export function zeroCents() {
  return cents(0)
}
