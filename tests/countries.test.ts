import assert from 'node:assert/strict'
import test from 'node:test'
import { COUNTRY_CATALOG, COUNTRY_POLYGONS, MAP_COUNTRIES } from '../src/data/countryCatalog.ts'
import { COUNTRIES, pickQuizCountries, pickQuizCountriesFromHeatmap } from '../src/data/countries.ts'
import { aggregateAsks, aggregateMisses, filterSessionsByContentMode, missRate } from '../src/lib/heatmap.ts'

test('catalog identities are unique and Locate targets all have map geometry and capitals', () => {
  assert.equal(new Set(COUNTRY_CATALOG.map((country) => country.code)).size, COUNTRY_CATALOG.length)
  assert.equal(new Set(COUNTRY_POLYGONS.map((polygon) => polygon.numericId)).size, COUNTRY_POLYGONS.length)
  assert.equal(COUNTRIES.length, 150)
  for (const country of COUNTRIES) {
    assert.ok(country.capital.trim())
    assert.ok(COUNTRY_POLYGONS.some((polygon) => polygon.code === country.code))
  }
})

test('Blitz and browse share capital metadata beyond the Locate bank', () => {
  assert.equal(MAP_COUNTRIES.find((country) => country.code === 'AO')?.capital, 'Luanda')
  assert.ok(!COUNTRIES.some((country) => country.code === 'AO'))
})

test('quiz sampling clamps invalid lengths and never duplicates a target', () => {
  assert.equal(pickQuizCountries(Number.NaN).length, 1)
  const deck = pickQuizCountries(999)
  assert.equal(deck.length, 150)
  assert.equal(new Set(deck.map((country) => country.code)).size, 150)
  const review = pickQuizCountriesFromHeatmap(5, { FR: 3 }, { FR: 3 })
  assert.equal(review.length, 5)
  assert.ok(review.some((country) => country.code === 'FR'))
  assert.equal(new Set(review.map((country) => country.code)).size, 5)
})

test('heatmap separates content modes and counts asks independently from misses', () => {
  const sessions = [
    { user_id: 'u', total_questions: 2, correct_answers: 1, missed_country_codes: ['FR'], asked_country_codes: ['FR', 'US'] },
    { user_id: 'u', content_mode: 'capitals' as const, total_questions: 1, correct_answers: 0, missed_country_codes: ['US'] },
  ]
  const countries = filterSessionsByContentMode(sessions, 'countries')
  assert.deepEqual(aggregateAsks(countries), { FR: 1, US: 1 })
  assert.deepEqual(aggregateMisses(countries), { FR: 1 })
  assert.equal(missRate(3, 4), 0.75)
  assert.equal(missRate(2, 0), 0)
  assert.deepEqual(aggregateAsks(filterSessionsByContentMode(sessions, 'capitals')), { US: 1 })
})
