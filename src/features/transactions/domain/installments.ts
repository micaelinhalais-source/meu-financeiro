import { cents, positiveCents, sumCents, type MoneyCents } from './money.ts'
import type {
  CardInstallment,
  CardPurchase,
  CreditCard,
  ResponsibilityAllocation,
  YearMonth,
} from './types.ts'
import { validateResponsibilityAllocations } from './responsibility.ts'

export function distributeInstallmentAmounts(
  totalCents: MoneyCents,
  count: number,
): MoneyCents[] {
  positiveCents(totalCents)
  if (!Number.isSafeInteger(count) || count < 1 || count > totalCents) {
    throw new RangeError('Installment count must be a positive integer with at least one cent per installment.')
  }

  const baseAmount = Math.floor(totalCents / count)
  const remainder = totalCents % count

  return Array.from({ length: count }, (_, index) =>
    cents(baseAmount + (index < remainder ? 1 : 0)),
  )
}

function isLeapYear(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
}

export function daysInMonth({ year, month }: YearMonth) {
  if (!Number.isInteger(year) || year < 1 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError('YearMonth must contain a valid year and a month from 1 to 12.')
  }

  if (month === 2) return isLeapYear(year) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

export function addMonths(month: YearMonth, amount: number): YearMonth {
  daysInMonth(month)
  if (!Number.isSafeInteger(amount)) throw new RangeError('Month offset must be an integer.')

  const index = month.year * 12 + (month.month - 1) + amount
  const year = Math.floor(index / 12)
  const nextMonth = (index % 12) + 1
  if (year < 1 || year > 9999) throw new RangeError('Resulting year is out of range.')
  return { year, month: nextMonth }
}

function formatDate(year: number, month: number, day: number) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export interface CardCycleDates {
  closingOn: string
  dueOn: string
}

export function validateCreditCard(card: CreditCard): void {
  if (!card.id.trim() || !card.userId.trim() || !card.name.trim()) {
    throw new TypeError('Card ID, user ID, and name are required.')
  }
  if (!Number.isSafeInteger(card.closingDay) || card.closingDay < 1 || card.closingDay > 31 ||
    !Number.isSafeInteger(card.dueDay) || card.dueDay < 1 || card.dueDay > 31) {
    throw new RangeError('Card closing and due days must be integers from 1 to 31.')
  }
  if (card.creditLimitCents !== undefined) positiveCents(card.creditLimitCents)
  if (card.availableLimitCents !== undefined) {
    cents(card.availableLimitCents)
    if (card.creditLimitCents !== undefined && card.availableLimitCents > card.creditLimitCents) {
      throw new RangeError('Manually informed available limit cannot exceed the total card limit.')
    }
  }
}

export function getFirstBillingMonth(purchasedOn: string, card: CreditCard): YearMonth {
  validateCreditCard(card)
  assertLocalDate(purchasedOn)
  const [year, month, day] = purchasedOn.split('-').map(Number)
  const purchaseMonth = { year, month }
  const effectiveClosingDay = Math.min(card.closingDay, daysInMonth(purchaseMonth))
  return day > effectiveClosingDay ? addMonths(purchaseMonth, 1) : purchaseMonth
}

export function getCardCycleDates(card: CreditCard, billingMonth: YearMonth): CardCycleDates {
  validateCreditCard(card)
  const closingDay = Math.min(card.closingDay, daysInMonth(billingMonth))
  const dueDayInBillingMonth = Math.min(card.dueDay, daysInMonth(billingMonth))
  const dueMonth = dueDayInBillingMonth > closingDay ? billingMonth : addMonths(billingMonth, 1)
  const dueDay = Math.min(card.dueDay, daysInMonth(dueMonth))
  return {
    closingOn: formatDate(billingMonth.year, billingMonth.month, closingDay),
    dueOn: formatDate(dueMonth.year, dueMonth.month, dueDay),
  }
}

function assertLocalDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) throw new RangeError('Purchase date must use the YYYY-MM-DD format.')
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (day < 1 || day > daysInMonth({ year, month })) {
    throw new RangeError('Purchase date must be a valid calendar date.')
  }
}

interface FlowEdge {
  to: number
  reverse: number
  capacity: number
}

function addFlowEdge(graph: FlowEdge[][], from: number, to: number, capacity: number) {
  const forward: FlowEdge = { to, reverse: graph[to].length, capacity }
  const reverse: FlowEdge = { to: from, reverse: graph[from].length, capacity: 0 }
  graph[from].push(forward)
  graph[to].push(reverse)
  return forward
}

function allocateResponsibilityMatrix(
  installmentAmounts: readonly MoneyCents[],
  purchaseAllocations: readonly ResponsibilityAllocation[],
  totalCents: MoneyCents,
): ResponsibilityAllocation[][] {
  const rows = installmentAmounts.length
  const columns = purchaseAllocations.length
  const base = Array.from({ length: rows }, () => Array<number>(columns).fill(0))
  const remainders = Array.from({ length: rows }, () => Array<bigint>(columns).fill(0n))
  const rowDeficits = Array<number>(rows).fill(0)
  const columnDeficits = Array<number>(columns).fill(0)
  const denominator = BigInt(totalCents)

  for (let row = 0; row < rows; row += 1) {
    let allocatedInRow = 0
    for (let column = 0; column < columns; column += 1) {
      const numerator = BigInt(installmentAmounts[row]) * BigInt(purchaseAllocations[column].amountCents)
      const share = Number(numerator / denominator)
      base[row][column] = share
      remainders[row][column] = numerator % denominator
      allocatedInRow += share
    }
    rowDeficits[row] = Number(installmentAmounts[row]) - allocatedInRow
  }

  for (let column = 0; column < columns; column += 1) {
    const allocatedInColumn = base.reduce((sum, row) => sum + row[column], 0)
    columnDeficits[column] = Number(purchaseAllocations[column].amountCents) - allocatedInColumn
  }

  const source = 0
  const rowStart = 1
  const columnStart = rowStart + rows
  const sink = columnStart + columns
  const graph = Array.from({ length: sink + 1 }, () => [] as FlowEdge[])
  const cellEdges = Array.from({ length: rows }, () => Array<FlowEdge | undefined>(columns).fill(undefined))

  rowDeficits.forEach((deficit, row) => addFlowEdge(graph, source, rowStart + row, deficit))
  columnDeficits.forEach((deficit, column) => addFlowEdge(graph, columnStart + column, sink, deficit))

  for (let row = 0; row < rows; row += 1) {
    const candidates = Array.from({ length: columns }, (_, column) => column)
      .filter((column) => remainders[row][column] > 0n)
      .sort((left, right) => {
        const difference = remainders[row][right] - remainders[row][left]
        return difference === 0n ? left - right : difference > 0n ? 1 : -1
      })

    for (const column of candidates) {
      cellEdges[row][column] = addFlowEdge(graph, rowStart + row, columnStart + column, 1)
    }
  }

  let flow = 0
  while (true) {
    const level = Array<number>(graph.length).fill(-1)
    const queue = [source]
    level[source] = 0
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const node = queue[cursor]
      for (const edge of graph[node]) {
        if (edge.capacity > 0 && level[edge.to] < 0) {
          level[edge.to] = level[node] + 1
          queue.push(edge.to)
        }
      }
    }
    if (level[sink] < 0) break

    const nextEdge = Array<number>(graph.length).fill(0)
    const send = (node: number, amount: number): number => {
      if (node === sink) return amount
      for (; nextEdge[node] < graph[node].length; nextEdge[node] += 1) {
        const edge = graph[node][nextEdge[node]]
        if (edge.capacity === 0 || level[edge.to] !== level[node] + 1) continue
        const sent = send(edge.to, Math.min(amount, edge.capacity))
        if (sent > 0) {
          edge.capacity -= sent
          graph[edge.to][edge.reverse].capacity += sent
          return sent
        }
      }
      return 0
    }

    let sent: number
    do {
      sent = send(source, Number.MAX_SAFE_INTEGER)
      flow += sent
    } while (sent > 0)
  }

  const requiredFlow = rowDeficits.reduce((sum, value) => sum + value, 0)
  if (flow !== requiredFlow) throw new Error('Could not distribute responsibility cents across installments exactly.')

  const allocationsByInstallment = base.map((row, rowIndex) => {
    const allocations = row.map((amount, columnIndex) => ({
      owner: purchaseAllocations[columnIndex].owner,
      amountCents: cents(amount + (cellEdges[rowIndex][columnIndex]?.capacity === 0 ? 1 : 0)),
    })).filter((allocation) => allocation.amountCents > 0)

    return allocations
  })

  allocationsByInstallment.forEach((allocations, index) => {
    if (sumCents(allocations.map((allocation) => allocation.amountCents)) !== installmentAmounts[index]) {
      throw new Error('Installment responsibility allocations do not equal the installment amount.')
    }
  })

  purchaseAllocations.forEach((allocation) => {
    const allocated = sumCents(allocationsByInstallment.map((installment) =>
      installment.find((item) => sameOwner(item.owner, allocation.owner))?.amountCents ?? cents(0),
    ))
    if (allocated !== allocation.amountCents) {
      throw new Error('Installment responsibility allocations do not equal the purchase allocation.')
    }
  })

  return allocationsByInstallment
}

function sameOwner(left: ResponsibilityAllocation['owner'], right: ResponsibilityAllocation['owner']) {
  return left.kind === right.kind && (left.kind === 'self' || (right.kind === 'third_party' && left.personId === right.personId))
}

export function createInstallmentSchedule(
  purchase: CardPurchase,
  card: CreditCard,
): CardInstallment[] {
  if (!purchase.id.trim() || !purchase.cardId.trim() || !purchase.userId.trim() || !purchase.categoryId.trim() || !purchase.description.trim()) {
    throw new TypeError('Purchase, card, user, category, and description are required.')
  }
  assertLocalDate(purchase.purchasedOn)
  positiveCents(purchase.amountCents)
  validateCreditCard(card)
  if (card.id !== purchase.cardId || card.userId !== purchase.userId) throw new RangeError('Purchase must use the supplied user card cycle.')
  const firstBillingMonth = getFirstBillingMonth(purchase.purchasedOn, card)
  validateResponsibilityAllocations(purchase.amountCents, purchase.allocations)

  const amounts = distributeInstallmentAmounts(purchase.amountCents, purchase.installmentCount)
  const allocations = allocateResponsibilityMatrix(amounts, purchase.allocations, purchase.amountCents)

  return amounts.map((amountCents, index) => {
    const billingMonth = addMonths(firstBillingMonth, index)
    const { dueOn } = getCardCycleDates(card, billingMonth)
    return {
      id: `${purchase.id}:installment:${index + 1}`,
      userId: purchase.userId,
      kind: 'expense',
      description: `${purchase.description} (${index + 1}/${amounts.length})`,
      amountCents,
      currency: purchase.currency,
      status: purchase.status,
      occurredOn: purchase.purchasedOn,
      dueOn,
      categoryId: purchase.categoryId,
      source: { kind: 'card_installment', id: purchase.id },
      accountId: purchase.cardId,
      purchaseId: purchase.id,
      cardId: purchase.cardId,
      sequence: index + 1,
      count: amounts.length,
      allocations: allocations[index],
      billingMonth,
    }
  })
}
