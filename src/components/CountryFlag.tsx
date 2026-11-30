import { getName } from 'i18n-iso-countries'

interface CountryFlagProps {
  code: string
  className?: string
  title?: string
}

/** ISO 3166-1 alpha-2 → flag image (flagcdn) */
export function CountryFlag({ code, className = '', title }: CountryFlagProps) {
  const lower = code.toLowerCase()
  const label = title ?? getName(code, 'en') ?? code
  // Somaliland isn't in flagcdn; use Wikimedia.
  const src =
    code.toUpperCase() === 'XL'
      ? 'https://upload.wikimedia.org/wikipedia/commons/4/4d/Flag_of_Somaliland.svg'
      : code.toUpperCase() === 'XA'
        ? 'https://upload.wikimedia.org/wikipedia/commons/1/1e/Flag_of_the_Turkish_Republic_of_Northern_Cyprus.svg'
        : `https://flagcdn.com/${lower}.svg`

  return (
    <span className={`country-flag-frame ${className}`.trim()} title={label}>
      <img
        src={src}
        alt={label ? `Flag of ${label}` : ''}
        loading="lazy"
        decoding="async"
        className="country-flag-img"
        draggable={false}
      />
    </span>
  )
}
