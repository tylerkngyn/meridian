import { geoContains, geoMercator, geoPath, type GeoPermissibleObjects } from 'd3-geo'
import { pointer, select } from 'd3-selection'
import { zoom as d3Zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useCountryFill } from '../hooks/useCountryFill'
import {
  useCountryPolygons,
  useElementSize,
  type CountryPolygon,
} from '../hooks/useCountryPolygons'
import {
  browseCapitalMarkerCode,
  getBrowseHoverParts,
  getCapitalLatLng,
} from '../lib/browseHover'
import { MAP_COLORS } from '../lib/mapTheme'
import type { MapViewProps } from './mapTypes'
import { MapNavControls } from './MapNavControls'

const BASE_WIDTH = 960
const BASE_HEIGHT = 480
const MERCATOR_SCALE = 155
const MIN_SCALE = 1
const MAX_SCALE = 8
const CLICK_SLOP = 10
/** Capital marker radius at k=1; screen size stays ~constant via r ∝ 1/k. */
const CAPITAL_MARKER_R = 3.2

export function FlatMapView({
  mode,
  missMap = {},
  askMap = {},
  maxMisses = 0,
  targetCode = null,
  selectedCode = null,
  lastResult = null,
  onCountryClick,
  onCountryHover,
  interactive = true,
  showHoverNames = false,
  hoverNameCodes = null,
  capitalHoverHints = false,
  showCapitalMarker = false,
  namedCodes = [],
  resultCorrectCodes = [],
  resultMissedCodes = [],
}: MapViewProps) {
  const { ref: containerRef, size } = useElementSize<HTMLDivElement>()
  const svgRef = useRef<SVGSVGElement | null>(null)
  const zoomRef = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null)
  const transformRef = useRef(zoomIdentity)
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null)
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [hoverLabel, setHoverLabel] = useState<{
    name: string
    capital?: string
    x: number
    y: number
  } | null>(null)
  const [transform, setTransform] = useState(() => zoomIdentity)
  const polygons = useCountryPolygons()
  const interactiveRef = useRef(interactive)
  const showHoverNamesRef = useRef(showHoverNames)
  const capitalHoverHintsRef = useRef(capitalHoverHints)
  const hoverNameCodesRef = useRef(hoverNameCodes)
  const onCountryClickRef = useRef(onCountryClick)
  const onCountryHoverRef = useRef(onCountryHover)
  const { fillFor } = useCountryFill({
    mode,
    missMap,
    askMap,
    maxMisses,
    targetCode,
    selectedCode,
    lastResult,
    hoveredId,
    interactive,
    showHoverNames,
    namedCodes,
    resultCorrectCodes,
    resultMissedCodes,
  })

  interactiveRef.current = interactive
  showHoverNamesRef.current = showHoverNames
  capitalHoverHintsRef.current = capitalHoverHints
  hoverNameCodesRef.current = hoverNameCodes
  onCountryClickRef.current = onCountryClick
  onCountryHoverRef.current = onCountryHover

  const projection = useMemo(
    () =>
      geoMercator()
        .scale(MERCATOR_SCALE)
        .translate([BASE_WIDTH / 2, BASE_HEIGHT / 1.55]),
    [],
  )

  const pathGen = useMemo(() => geoPath(projection), [projection])

  const capitalMarker = useMemo(() => {
    const code = browseCapitalMarkerCode(showCapitalMarker, selectedCode)
    if (!code) return null
    const latLng = getCapitalLatLng(code)
    if (!latLng) return null
    return { code, lat: latLng[0], lng: latLng[1] }
  }, [showCapitalMarker, selectedCode])

  useEffect(() => {
    setHoveredId(null)
    setHoverLabel(null)
  }, [mode, showHoverNames])

  const pickCountry = useCallback(
    (svgX: number, svgY: number, t: typeof zoomIdentity) => {
      const x = (svgX - t.x) / t.k
      const y = (svgY - t.y) / t.k
      const lngLat = projection.invert?.([x, y])
      if (!lngLat) return null

      for (const poly of polygons) {
        if (geoContains(poly as GeoJSON.Feature, lngLat)) {
          return poly
        }
      }
      return null
    },
    [polygons, projection],
  )

  useEffect(() => {
    const svg = svgRef.current
    const shell = containerRef.current
    if (!svg || !shell) return

    const behavior = d3Zoom<SVGSVGElement, unknown>()
      .scaleExtent([MIN_SCALE, MAX_SCALE])
      .extent([
        [0, 0],
        [BASE_WIDTH, BASE_HEIGHT],
      ])
      .translateExtent([
        [0, 0],
        [BASE_WIDTH, BASE_HEIGHT],
      ])
      .filter((event) => {
        if (event.type === 'wheel') return true
        return !event.ctrlKey && !event.button
      })
      .on('zoom', (event) => {
        transformRef.current = event.transform
        setTransform(event.transform)
      })

    zoomRef.current = behavior
    const root = select(svg)
    root.call(behavior)

    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      pointerDownRef.current = { x: event.clientX, y: event.clientY }
    }

    const onPointerUp = (event: PointerEvent) => {
      const start = pointerDownRef.current
      pointerDownRef.current = null
      if (!start || event.button !== 0) return
      if (!interactiveRef.current || !onCountryClickRef.current) return

      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y)
      if (moved > CLICK_SLOP) return

      const [svgX, svgY] = pointer(event, svg)
      const hit = pickCountry(svgX, svgY, transformRef.current)
      if (!hit?.code) return
      onCountryClickRef.current(hit.code, hit.numericId)
    }

    const onPointerMove = (event: PointerEvent) => {
      if (!showHoverNamesRef.current && !interactiveRef.current) {
        setHoveredId(null)
        setHoverLabel(null)
        return
      }

      const [svgX, svgY] = pointer(event, svg)
      const hit = pickCountry(svgX, svgY, transformRef.current)

      if (showHoverNamesRef.current && hit) {
        const codes = hoverNameCodesRef.current
        if (codes && (!hit.code || !codes.includes(hit.code))) {
          setHoveredId(null)
          setHoverLabel(null)
          onCountryHoverRef.current?.(null)
          return
        }
      }

      setHoveredId(hit?.numericId ?? null)
      onCountryHoverRef.current?.(hit?.code ?? null)

      if (showHoverNamesRef.current && hit) {
        const fallback = hit.name || hit.properties?.name || hit.code || ''
        const shellRect = shell.getBoundingClientRect()
        const parts = capitalHoverHintsRef.current
          ? getBrowseHoverParts(hit.code, fallback)
          : { name: fallback }
        setHoverLabel({
          name: parts.name,
          capital: parts.capital,
          x: event.clientX - shellRect.left,
          y: event.clientY - shellRect.top,
        })
      } else {
        setHoverLabel(null)
      }
    }

    const onPointerLeave = () => {
      setHoveredId(null)
      setHoverLabel(null)
      onCountryHoverRef.current?.(null)
    }

    svg.addEventListener('pointerdown', onPointerDown)
    svg.addEventListener('pointerup', onPointerUp)
    svg.addEventListener('pointermove', onPointerMove)
    svg.addEventListener('pointerleave', onPointerLeave)

    return () => {
      svg.removeEventListener('pointerdown', onPointerDown)
      svg.removeEventListener('pointerup', onPointerUp)
      svg.removeEventListener('pointermove', onPointerMove)
      svg.removeEventListener('pointerleave', onPointerLeave)
      root.on('.zoom', null)
      zoomRef.current = null
    }
  }, [size.width, size.height, pickCountry, containerRef])

  const zoomBy = useCallback((direction: 1 | -1) => {
    const svg = svgRef.current
    const behavior = zoomRef.current
    if (!svg || !behavior) return
    select(svg).call(behavior.scaleBy, direction < 0 ? 1.35 : 1 / 1.35)
  }, [])

  const resetView = useCallback(() => {
    const svg = svgRef.current
    const behavior = zoomRef.current
    if (!svg || !behavior) return
    select(svg).call(behavior.transform, zoomIdentity)
  }, [])

  return (
    <div
      ref={containerRef}
      className="map-shell map-shell--flat relative h-full w-full overflow-hidden bg-white"
      role="img"
      aria-label="2D world map"
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${BASE_WIDTH} ${BASE_HEIGHT}`}
        preserveAspectRatio="xMidYMid slice"
        className="h-full w-full touch-none"
        style={{
          background: MAP_COLORS.canvas,
          cursor: 'default',
        }}
      >
        <rect
          width={BASE_WIDTH}
          height={BASE_HEIGHT}
          fill={MAP_COLORS.ocean}
        />
        <g transform={transform.toString()} style={{ pointerEvents: 'none' }}>
          {polygons.map((f: CountryPolygon) => {
            const d = pathGen(f as unknown as GeoPermissibleObjects) ?? ''
            if (!d) return null

            let stroke: string = MAP_COLORS.border
            let strokeWidth = 0.75
            const missCount = f.code ? (missMap[f.code] ?? 0) : 0
            const askCount = f.code ? (askMap[f.code] ?? 0) : 0
            if (mode === 'heatmap' && selectedCode && f.code === selectedCode) {
              stroke = missCount > 0 || askCount > 0 ? '#334155' : MAP_COLORS.selected
              strokeWidth = missCount > 0 || askCount > 0 ? 2.1 : 1.35
            } else if (f.code && resultMissedCodes.includes(f.code)) {
              stroke = MAP_COLORS.wrong
              strokeWidth = 1.35
            } else if (f.code && resultCorrectCodes.includes(f.code)) {
              stroke = MAP_COLORS.correct
              strokeWidth = 1.35
            } else if (lastResult === 'correct' && f.code === selectedCode) {
              stroke = MAP_COLORS.correct
              strokeWidth = 1.45
            } else if (lastResult === 'wrong') {
              if (f.code === selectedCode) {
                stroke = MAP_COLORS.wrong
                strokeWidth = 1.45
              } else if (f.code === targetCode) {
                stroke = MAP_COLORS.correct
                strokeWidth = 1.45
              }
            }

            return (
              <path
                key={f.numericId}
                d={d}
                fill={fillFor(f.numericId, f.code)}
                stroke={stroke}
                strokeWidth={strokeWidth}
                vectorEffect="non-scaling-stroke"
              />
            )
          })}
          {capitalMarker &&
            (() => {
              const xy = projection([capitalMarker.lng, capitalMarker.lat])
              if (!xy) return null
              const [cx, cy] = xy
              const r = CAPITAL_MARKER_R / transform.k
              return (
                <g className="map-capital-marker" pointerEvents="none">
                  <circle
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill={MAP_COLORS.capitalMarker}
                    stroke="#ffffff"
                    strokeWidth={1.25}
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              )
            })()}
        </g>
      </svg>

      {showHoverNames && hoverLabel?.name && (
        <div
          className="map-country-tooltip"
          style={{ left: hoverLabel.x + 14, top: hoverLabel.y + 14 }}
        >
          <div className="map-hover-country">{hoverLabel.name}</div>
          {hoverLabel.capital ? (
            <div className="map-hover-capital">{hoverLabel.capital}</div>
          ) : null}
        </div>
      )}

      <MapNavControls
        showSpin={false}
        onZoomIn={() => zoomBy(-1)}
        onZoomOut={() => zoomBy(1)}
        onReset={resetView}
      />
    </div>
  )
}
