import isoCountries from 'i18n-iso-countries'
import { feature } from 'topojson-client'
import type { FeatureCollection, Geometry } from 'geojson'
import type { GeometryCollection, Topology } from 'topojson-specification'
import countriesTopology from 'world-atlas/countries-110m.json' with { type: 'json' }
import extraCapitals from './mapExtraCapitals.json' with { type: 'json' }
import { LOCATE_METADATA } from './countryMetadata.ts'
import { DISPLAY_NAME_BY_CODE, syntheticCodeFromName, TERRITORY_BY_NAME } from './territoryCodes.ts'
import type { Country } from '../types'

export interface CountryPolygon {
  type: 'Feature'
  geometry: Geometry
  properties: { name?: string } | null
  id?: string | number
  numericId: string
  code: string
  name: string
}

export interface CatalogCountry extends Country {
  /** Preserve the curated, clickable 150-country Locate bank. */
  locateEligible: boolean
}

const metadataByNumeric = Object.fromEntries(LOCATE_METADATA.map((country) => [country.numericId, country]))
const capitals: Record<string, string> = extraCapitals
const topology = countriesTopology as unknown as Topology<{ countries: GeometryCollection }>
const collection = feature(topology, topology.objects.countries) as FeatureCollection<Geometry, { name?: string }>

export const COUNTRY_POLYGONS: CountryPolygon[] = collection.features.map((polygon) => {
  const rawName = polygon.properties?.name?.trim() ?? ''
  const territory = TERRITORY_BY_NAME[rawName]
  const numericId = territory?.numericId ?? (polygon.id != null ? String(polygon.id).padStart(3, '0') : `x-${rawName}`)
  const metadata = metadataByNumeric[numericId]
  const isoCode = numericId.startsWith('x-') ? undefined : isoCountries.numericToAlpha2(numericId)
  const code = metadata?.code ?? isoCode ?? territory?.code ?? syntheticCodeFromName(rawName)
  const name = metadata?.name ?? territory?.name ?? DISPLAY_NAME_BY_CODE[code] ?? (rawName || code)
  return { ...polygon, numericId, code, name }
})

/** One source for identity, capital names and game eligibility across the app. */
export const COUNTRY_CATALOG: CatalogCountry[] = COUNTRY_POLYGONS.map((polygon) => {
  const metadata = metadataByNumeric[polygon.numericId]
  return {
    code: polygon.code,
    numericId: polygon.numericId,
    name: polygon.name,
    capital: metadata?.capital ?? capitals[polygon.code] ?? '',
    locateEligible: Boolean(metadata),
  }
}).sort((a, b) => a.name.localeCompare(b.name))

export const COUNTRY_BY_CODE = Object.fromEntries(COUNTRY_CATALOG.map((country) => [country.code, country]))
export const COUNTRY_BY_NUMERIC = Object.fromEntries(COUNTRY_CATALOG.map((country) => [country.numericId, country]))
export const MAP_COUNTRIES = COUNTRY_CATALOG
