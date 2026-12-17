declare const moneyCentsBrand: unique symbol

/** Amounts in the domain are non-negative integer cents. Debits and credits use entry kinds. */
export type MoneyCents = number & { readonly [moneyCentsBrand]: true }

export function cents(value: number): MoneyCents {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError('Money must be a non-negative safe integer number of cents.')
  }

  return value as MoneyCents
}

export function positiveCents(value: number): MoneyCents {
  const amount = cents(value)
  if (amount === 0) throw new RangeError('Money amount must be greater than zero.')
  return amount
}

export function sumCents(values: readonly MoneyCents[]): MoneyCents {
  const total = values.reduce((sum, value) => sum + BigInt(value), 0n)
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError('Money total exceeds the safe integer range.')
  }
  return cents(Number(total))
}

export function subtractCents(total: MoneyCents, amount: MoneyCents): MoneyCents {
  if (amount > total) throw new RangeError('A subtraction cannot produce a negative balance.')
  return cents(total - amount)
}
