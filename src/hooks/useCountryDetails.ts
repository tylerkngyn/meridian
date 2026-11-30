import { useEffect, useState } from 'react'
import { getCountryWit } from '../lib/countryWit'
import {
  fetchCountryDetails,
  type RestCountryDetails,
} from '../lib/restCountries'

interface CountryDetailsState {
  loading: boolean
  error: string | null
  details: RestCountryDetails | null
  wit: string | null
}

export function useCountryDetails(code: string | null) {
  const [state, setState] = useState<CountryDetailsState>({
    loading: false,
    error: null,
    details: null,
    wit: null,
  })

  useEffect(() => {
    if (!code) {
      setState({ loading: false, error: null, details: null, wit: null })
      return
    }

    let cancelled = false
    setState({ loading: true, error: null, details: null, wit: null })

    fetchCountryDetails(code)
      .then(async (details) => {
        const wit = await getCountryWit(details)
        if (cancelled) return
        setState({
          loading: false,
          error: null,
          details,
          wit,
        })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setState({
          loading: false,
          error: err instanceof Error ? err.message : 'Failed to load country',
          details: null,
          wit: null,
        })
      })

    return () => {
      cancelled = true
    }
  }, [code])

  return state
}
