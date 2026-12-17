import { cents, positiveCents, type MoneyCents } from '../domain/money.ts'

export function parseBrlToCents(input: string, options: { allowZero?: boolean } = {}): MoneyCents {
  const value = input.trim().replace(/\s/g, '')
  if (!value) throw new RangeError('Informe um valor.')

  let whole: string
  let fraction: string
  if (value.includes(',')) {
    const parts = value.split(',')
    if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[1])) throw new RangeError('Use até duas casas decimais.')
    whole = parts[0].replace(/\./g, '')
    fraction = parts[1].padEnd(2, '0')
    if (!/^\d+$/.test(whole)) throw new RangeError('Informe um valor monetário válido.')
  } else if (value.includes('.')) {
    if (/^\d{1,3}(?:\.\d{3})+$/.test(value)) {
      whole = value.replace(/\./g, '')
      fraction = '00'
    } else {
      const parts = value.split('.')
      if (parts.length !== 2 || !/^\d{1,2}$/.test(parts[1]) || !/^\d+$/.test(parts[0])) {
        throw new RangeError('Informe um valor monetário válido com até duas casas decimais.')
      }
      whole = parts[0]
      fraction = parts[1].padEnd(2, '0')
    }
  } else {
    if (!/^\d+$/.test(value)) throw new RangeError('Informe um valor monetário válido.')
    whole = value
    fraction = '00'
  }

  const amount = Number(whole) * 100 + Number(fraction)
  const parsed = cents(amount)
  return options.allowZero ? parsed : positiveCents(parsed)
}
