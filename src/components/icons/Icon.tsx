import type { SVGProps } from 'react'

const paths: Record<string, string> = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z',
  arrows: 'M7 7h11l-3-3m3 3-3 3M17 17H6l3 3m-3-3 3-3',
  calendar: 'M8 2v4m8-4v4M3 10h18M5 4h14a2 2 0 0 1 2 2v13H3V6a2 2 0 0 1 2-2Z',
  chart: 'M4 19V5m0 14h17M8 15l3-4 3 2 5-7',
  wallet: 'M4 6.5h15a2 2 0 0 1 2 2V19H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14M21 11h-5a2 2 0 0 0 0 4h5z',
  card: 'M3 6h18v12H3z M3 10h18m-14 4h4',
  users: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m6-10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm7-7a4 4 0 0 1 0 8m2 3a4 4 0 0 1 3 4v2',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-5v2m0 14v2m9-9h-2M5 12H3m15.36-6.36-1.42 1.42M7.06 16.94l-1.42 1.42m12.72 0-1.42-1.42M7.06 7.06 5.64 5.64',
  search: 'm20 20-4-4m2-5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12h4',
  plus: 'M12 5v14m-7-7h14',
  chevron: 'm9 18 6-6-6-6',
  down: 'm7 10 5 5 5-5',
  trend: 'M3 17 9 11l4 4 8-9m-6 0h6v6',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  close: 'M18 6 6 18M6 6l12 12',
}

export type IconName = keyof typeof paths

export function Icon({ name, ...props }: SVGProps<SVGSVGElement> & { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      {paths[name].split(' M').map((segment, index) => (
        <path key={`${name}-${index}`} d={`${index ? 'M' : ''}${segment}`} />
      ))}
    </svg>
  )
}
