import { geoCentroid, geoContains } from 'd3-geo'
import Globe, { type GlobeMethods } from 'react-globe.gl'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MeshPhongMaterial, Quaternion, Vector3 } from 'three'
import { TrackballControls } from 'three/examples/jsm/controls/TrackballControls.js'
import { useCountryFill } from '../hooks/useCountryFill'
import {
  useCountryPolygons,
  useElementSize,
  type CountryPolygon,
} from '../hooks/useCountryPolygons'
import { MAP_COLORS } from '../lib/mapTheme'
import {
  browseCapitalMarkerCode,
  formatBrowseHoverLabelHtml,
  getCapitalLatLng,
} from '../lib/browseHover'
import type { MapViewProps } from './mapTypes'
import { MapNavControls } from './MapNavControls'

const DEFAULT_POV = { lat: 12, lng: 10, altitude: 2.15 }
const GLOBE_RADIUS = 100
const MIN_DISTANCE = 140
const MAX_DISTANCE = 520
const ZOOM_FACTOR = 1.18
const CLICK_SLOP = 8
const REVEAL_DELAY_MS = 700
const FLY_DURATION_MS = 1200
const WORLD_UP = new Vector3(0, 1, 0)
/** Highest polygonAltitude used for hover/selection rise (quiz highlight). */
const MAX_POLYGON_ALTITUDE = 0.02
/** Keep capital dots clearly above raised country polygons. */
const CAPITAL_POINT_ALTITUDE = MAX_POLYGON_ALTITUDE + 0.012
/** Angular radius at DEFAULT_POV distance — larger world size when far, smaller when close. */
const CAPITAL_RADIUS_REF = 0.35
const CAPITAL_RADIUS_REF_DIST = GLOBE_RADIUS * (1 + DEFAULT_POV.altitude)
const CAPITAL_RADIUS_MIN = 0.12
const CAPITAL_RADIUS_MAX = 0.55

/** Screen-approximate sizing: radius ∝ cameraDistance, clamped. */
function capitalRadiusFromDistance(distance: number) {
  const r = CAPITAL_RADIUS_REF * (distance / CAPITAL_RADIUS_REF_DIST)
  return Math.min(CAPITAL_RADIUS_MAX, Math.max(CAPITAL_RADIUS_MIN, r))
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function lerpLng(a: number, b: number, t: number) {
  const delta = ((b - a + 540) % 360) - 180
  return a + delta * t
}

function povToPosition(lat: number, lng: number, altitude: number) {
  const phi = ((90 - lat) * Math.PI) / 180
  const theta = ((90 - lng) * Math.PI) / 180
  const r = GLOBE_RADIUS * (1 + altitude)
  const phiSin = Math.sin(phi)
  return new Vector3(
    r * phiSin * Math.cos(theta),
    r * Math.cos(phi),
    r * phiSin * Math.sin(theta),
  )
}

/** Fly to a POV while smoothly unwinding roll back to north-up. */
function flyUpright(
  globe: GlobeMethods,
  trackball: TrackballControls | null,
  pov: { lat: number; lng: number; altitude: number },
  durationMs: number,
  cameraAnimatingRef: { current: boolean },
  onDone?: () => void,
): () => void {
  const camera = globe.camera()
  const startPov = globe.pointOfView()
  const startQuat = camera.quaternion.clone()
  const endPos = povToPosition(pov.lat, pov.lng, pov.altitude)

  // Capture the north-up orientation at the destination
  const savedPos = camera.position.clone()
  const savedQuat = camera.quaternion.clone()
  const savedUp = camera.up.clone()
  camera.position.copy(endPos)
  camera.up.copy(WORLD_UP)
  camera.lookAt(0, 0, 0)
  const endQuat = camera.quaternion.clone()
  camera.position.copy(savedPos)
  camera.quaternion.copy(savedQuat)
  camera.up.copy(savedUp)

  const applyPose = (position: Vector3, quat: Quaternion) => {
    camera.position.copy(position)
    camera.quaternion.copy(quat)
    camera.up.set(0, 1, 0).applyQuaternion(quat).normalize()
  }

  const finish = () => {
    camera.position.copy(endPos)
    camera.up.copy(WORLD_UP)
    camera.lookAt(0, 0, 0)
    trackball?.update()
    camera.up.copy(WORLD_UP)
    camera.lookAt(0, 0, 0)
    cameraAnimatingRef.current = false
    onDone?.()
  }

  cameraAnimatingRef.current = true

  if (durationMs <= 0) {
    finish()
    return () => {}
  }

  let cancelled = false
  const startTime = performance.now()
  const pos = new Vector3()
  const quat = new Quaternion()

  const tick = () => {
    if (cancelled) return
    const raw = Math.min(1, (performance.now() - startTime) / durationMs)
    const t = easeInOutCubic(raw)

    const lat = startPov.lat + (pov.lat - startPov.lat) * t
    const lng = lerpLng(startPov.lng, pov.lng, t)
    const altitude = startPov.altitude + (pov.altitude - startPov.altitude) * t
    pos.copy(povToPosition(lat, lng, altitude))
    quat.slerpQuaternions(startQuat, endQuat, t)
    applyPose(pos, quat)

    if (raw < 1) {
      requestAnimationFrame(tick)
      return
    }
    finish()
  }
  requestAnimationFrame(tick)

  return () => {
    cancelled = true
    cameraAnimatingRef.current = false
  }
}

function quizStrokeColor(
  code: string | undefined,
  selectedCode: string | null,
  targetCode: string | null,
  lastResult: 'correct' | 'wrong' | null,
  mode: string,
  missCount = 0,
  askCount = 0,
  resultCorrect = false,
  resultMissed = false,
): string {
  if (mode === 'heatmap' && selectedCode && code === selectedCode) {
    return missCount > 0 || askCount > 0 ? '#334155' : MAP_COLORS.selected
  }
  if (resultMissed) return MAP_COLORS.wrong
  if (resultCorrect) return MAP_COLORS.correct
  if (lastResult === 'correct' && code === selectedCode) {
    return MAP_COLORS.correct
  }
  if (lastResult === 'wrong') {
    if (code === selectedCode) return MAP_COLORS.wrong
    if (code === targetCode) return MAP_COLORS.correct
  }
  return MAP_COLORS.border
}

export function GlobeView({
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
  flyToCode = null,
  flyToNonce = 0,
  namedCodes = [],
  resultCorrectCodes = [],
  resultMissedCodes = [],
}: MapViewProps) {
  const [reducedMotion, setReducedMotion] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  const [autoSpin, setAutoSpin] = useState(!reducedMotion)
  const globeRef = useRef<GlobeMethods | undefined>(undefined)
  const trackballRef = useRef<TrackballControls | null>(null)
  /** Live spin gate used by the RAF loop (may be forced off during camera flies). */
  const autoSpinRef = useRef(!reducedMotion)
  /** User preference from Space / spin toggle — never overwritten by flies. */
  const autoSpinDesiredRef = useRef(!reducedMotion)
  const draggingRef = useRef(false)
  const cameraAnimatingRef = useRef(false)
  const pointerDownRef = useRef<{ x: number; y: number } | null>(null)
  const interactiveRef = useRef(interactive)
  const showHoverNamesRef = useRef(showHoverNames)
  const hoverNameCodesRef = useRef(hoverNameCodes)
  const onCountryClickRef = useRef(onCountryClick)
  const onCountryHoverRef = useRef(onCountryHover)
  const polygonsRef = useRef<CountryPolygon[]>([])
  const { ref: containerRef, size } = useElementSize<HTMLDivElement>()
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [capitalPointRadius, setCapitalPointRadius] = useState(() =>
    capitalRadiusFromDistance(CAPITAL_RADIUS_REF_DIST),
  )
  const capitalRadiusRef = useRef(capitalPointRadius)
  const polygons = useCountryPolygons()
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
  hoverNameCodesRef.current = hoverNameCodes
  onCountryClickRef.current = onCountryClick
  onCountryHoverRef.current = onCountryHover
  polygonsRef.current = polygons

  const capitalPoints = useMemo(() => {
    const code = browseCapitalMarkerCode(showCapitalMarker, selectedCode)
    if (!code) return [] as { lat: number; lng: number; code: string }[]
    const latLng = getCapitalLatLng(code)
    if (!latLng) return []
    return [{ lat: latLng[0], lng: latLng[1], code }]
  }, [showCapitalMarker, selectedCode])

  const globeMaterial = useMemo(
    () =>
      new MeshPhongMaterial({
        color: MAP_COLORS.globe,
        shininess: 6,
        transparent: false,
      }),
    [],
  )

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => {
      setReducedMotion(preference.matches)
      if (preference.matches) setAutoSpin(false)
    }
    preference.addEventListener('change', onChange)
    return () => preference.removeEventListener('change', onChange)
  }, [])

  useEffect(() => {
    autoSpinDesiredRef.current = autoSpin
    // Apply immediately unless a camera fly is holding spin paused.
    if (!cameraAnimatingRef.current) {
      autoSpinRef.current = autoSpin
    }
  }, [autoSpin])

  const restoreAutoSpin = useCallback(() => {
    draggingRef.current = false
    autoSpinRef.current = autoSpinDesiredRef.current
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (event.repeat || event.defaultPrevented) return

      const target = event.target as HTMLElement | null
      if (target?.closest('button, a, input, textarea, select, [contenteditable], [role="dialog"], [role="button"]')) return

      event.preventDefault()
      // Toggle preference only — never restart camera flies.
      setAutoSpin((v) => !v)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    setHoveredId(null)
  }, [mode])

  // After a wrong quiz guess, wait 1s then fly upright to the correct country
  useEffect(() => {
    if (mode !== 'quiz' || lastResult !== 'wrong' || !targetCode) return

    let cancelFly: (() => void) | undefined
    const timer = window.setTimeout(() => {
      const globe = globeRef.current
      const poly = polygonsRef.current.find((p) => p.code === targetCode)
      if (!globe || !poly) return

      const [lng, lat] = geoCentroid(poly as GeoJSON.Feature)
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return

      const currentAltitude = globe.pointOfView().altitude
      draggingRef.current = true
      autoSpinRef.current = false
      cancelFly = flyUpright(
        globe,
        trackballRef.current,
        { lat, lng, altitude: currentAltitude },
        reducedMotion ? 0 : FLY_DURATION_MS,
        cameraAnimatingRef,
        restoreAutoSpin,
      )
    }, REVEAL_DELAY_MS)

    return () => {
      window.clearTimeout(timer)
      cancelFly?.()
      restoreAutoSpin()
    }
  }, [mode, lastResult, targetCode, selectedCode, restoreAutoSpin, reducedMotion])

  // Browse search / external focus: fly upright to the requested country
  useEffect(() => {
    if (!flyToCode || !flyToNonce) return

    const globe = globeRef.current
    const poly = polygonsRef.current.find((p) => p.code === flyToCode)
    if (!globe || !poly) return

    const [lng, lat] = geoCentroid(poly as GeoJSON.Feature)
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return

    const currentAltitude = Math.min(
      Math.max(globe.pointOfView().altitude, 1.35),
      2.4,
    )
    draggingRef.current = true
    autoSpinRef.current = false
    const cancelFly = flyUpright(
      globe,
      trackballRef.current,
      { lat, lng, altitude: currentAltitude },
      reducedMotion ? 0 : FLY_DURATION_MS,
      cameraAnimatingRef,
      restoreAutoSpin,
    )

    return () => {
      cancelFly()
      restoreAutoSpin()
    }
  }, [flyToCode, flyToNonce, restoreAutoSpin, reducedMotion])

  useEffect(() => {
    return () => {
      trackballRef.current?.dispose()
      trackballRef.current = null
    }
  }, [])

  const setupTrackball = useCallback(() => {
    const globe = globeRef.current
    if (!globe) return

    const orbit = globe.controls()
    orbit.enabled = false
    orbit.autoRotate = false

    trackballRef.current?.dispose()

    const camera = globe.camera()
    const dom = globe.renderer().domElement
    const trackball = new TrackballControls(camera, dom)
    trackball.noPan = true
    trackball.rotateSpeed = 4.2
    trackball.zoomSpeed = 1.15
    trackball.dynamicDampingFactor = 0.12
    trackball.minDistance = MIN_DISTANCE
    trackball.maxDistance = MAX_DISTANCE
    trackball.target.set(0, 0, 0)
    trackballRef.current = trackball

    globe.pointOfView({ ...DEFAULT_POV }, 0)
    camera.up.copy(WORLD_UP)
    camera.lookAt(0, 0, 0)
    trackball.update()
  }, [])

  useEffect(() => {
    let frame = 0
    const spinAxis = new Vector3(0, 1, 0)

    const tick = () => {
      const trackball = trackballRef.current
      if (trackball) {
        if (!cameraAnimatingRef.current) {
          if (autoSpinRef.current && !draggingRef.current) {
            trackball.object.position.applyAxisAngle(spinAxis, 0.0035)
            trackball.object.lookAt(trackball.target)
          }
          trackball.update()
        }

        const distance = trackball.object.position.distanceTo(trackball.target)
        const nextRadius = capitalRadiusFromDistance(distance)
        if (Math.abs(nextRadius - capitalRadiusRef.current) > 0.004) {
          capitalRadiusRef.current = nextRadius
          setCapitalPointRadius(nextRadius)
        }
      }
      frame = requestAnimationFrame(tick)
    }

    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [])

  useEffect(() => {
    if (size.width === 0) return
    const globe = globeRef.current
    const dom = globe?.renderer()?.domElement
    if (!dom) return

    const onDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      draggingRef.current = true
      pointerDownRef.current = { x: event.clientX, y: event.clientY }
    }

    const onUp = (event: PointerEvent) => {
      const start = pointerDownRef.current
      pointerDownRef.current = null
      draggingRef.current = false
      if (!start || event.button !== 0) return
      if (!interactiveRef.current || !onCountryClickRef.current) return

      const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y)
      if (moved > CLICK_SLOP) return

      const rect = dom.getBoundingClientRect()
      const coords = globe.toGlobeCoords(event.clientX - rect.left, event.clientY - rect.top)
      if (!coords) return

      const hit = polygonsRef.current.find((poly) =>
        geoContains(poly as GeoJSON.Feature, [coords.lng, coords.lat]),
      )
      if (!hit?.code) return
      onCountryClickRef.current(hit.code, hit.numericId)
    }

    dom.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    return () => {
      dom.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
    }
  }, [size.width, size.height])

  const zoomBy = useCallback((direction: 1 | -1) => {
    const trackball = trackballRef.current
    if (!trackball) return

    const cam = trackball.object
    const target = trackball.target
    const offset = cam.position.clone().sub(target)
    const distance = offset.length()
    const next = Math.min(
      MAX_DISTANCE,
      Math.max(MIN_DISTANCE, direction < 0 ? distance / ZOOM_FACTOR : distance * ZOOM_FACTOR),
    )
    offset.setLength(next)
    cam.position.copy(target).add(offset)
    trackball.update()
  }, [])

  const resetView = useCallback(() => {
    const globe = globeRef.current
    if (!globe) return
    draggingRef.current = true
    flyUpright(
      globe,
      trackballRef.current,
      { ...DEFAULT_POV },
      reducedMotion ? 0 : 600,
      cameraAnimatingRef,
      () => {
        draggingRef.current = false
      },
    )
  }, [reducedMotion])

  return (
    <div
      ref={containerRef}
      className="map-shell relative h-full w-full overflow-hidden bg-white"
      role="img"
      aria-label="3D world globe"
    >
      {size.width > 0 && size.height > 0 && (
        <Globe
          ref={globeRef}
          width={size.width}
          height={size.height}
          backgroundColor={MAP_COLORS.canvas}
          globeImageUrl={null}
          bumpImageUrl={null}
          globeMaterial={globeMaterial}
          showAtmosphere
          atmosphereColor={MAP_COLORS.atmosphere}
          atmosphereAltitude={0.1}
          polygonsData={polygons}
          polygonGeoJsonGeometry="geometry"
          polygonCapColor={(poly) => {
            const d = poly as { numericId: string; code?: string }
            return fillFor(d.numericId, d.code)
          }}
          polygonSideColor={() => MAP_COLORS.side}
          polygonStrokeColor={(poly) => {
            const d = poly as { code?: string }
            const missCount = d.code ? (missMap[d.code] ?? 0) : 0
            const askCount = d.code ? (askMap[d.code] ?? 0) : 0
            return quizStrokeColor(
              d.code,
              selectedCode,
              targetCode,
              lastResult,
              mode,
              missCount,
              askCount,
              Boolean(d.code && resultCorrectCodes.includes(d.code)),
              Boolean(d.code && resultMissedCodes.includes(d.code)),
            )
          }}
          polygonAltitude={(poly) => {
            const d = poly as { numericId: string; code?: string }
            const isResultHighlight =
              Boolean(d.code) &&
              (resultMissedCodes.includes(d.code!) || resultCorrectCodes.includes(d.code!))
            const isQuizHighlight =
              Boolean(lastResult) &&
              (d.code === selectedCode ||
                (lastResult === 'wrong' && d.code === targetCode))
            if (isResultHighlight) return 0.016
            if (isQuizHighlight) return 0.02
            if (mode === 'heatmap' && selectedCode && d.code === selectedCode) return 0.018
            if (hoveredId === d.numericId) return 0.014
            if (mode === 'heatmap' && d.code && ((missMap[d.code] ?? 0) > 0 || (askMap[d.code] ?? 0) > 0))
              return 0.01
            return 0.006
          }}
          polygonsTransitionDuration={reducedMotion ? 0 : 180}
          polygonLabel={(poly) => {
            if (!showHoverNames) return ''
            const d = poly as CountryPolygon
            if (hoverNameCodes && (!d.code || !hoverNameCodes.includes(d.code))) {
              return ''
            }
            const fallback = d.name || d.properties?.name || ''
            return capitalHoverHints
              ? formatBrowseHoverLabelHtml(d.code, fallback)
              : fallback
          }}
          pointsData={capitalPoints}
          pointLat="lat"
          pointLng="lng"
          pointAltitude={CAPITAL_POINT_ALTITUDE}
          pointRadius={capitalPointRadius}
          pointColor={() => MAP_COLORS.capitalMarker}
          pointsMerge={false}
          // Default is 1000ms and scales new points up from the surface — feels like lag.
          pointsTransitionDuration={0}
          pointLabel={() => ''}
          onGlobeReady={setupTrackball}
          onPolygonHover={(poly) => {
            if (!interactive && !showHoverNames) {
              setHoveredId(null)
              onCountryHoverRef.current?.(null)
              return
            }
            const country = poly as { numericId: string; code?: string } | null
            const codes = hoverNameCodesRef.current
            if (
              showHoverNamesRef.current &&
              codes &&
              country?.code &&
              !codes.includes(country.code)
            ) {
              setHoveredId(null)
              onCountryHoverRef.current?.(null)
              return
            }
            setHoveredId(country?.numericId ?? null)
            onCountryHoverRef.current?.(country?.code ?? null)
          }}
        />
      )}

      <MapNavControls
        showSpin
        autoSpin={autoSpin}
        onZoomIn={() => zoomBy(-1)}
        onZoomOut={() => zoomBy(1)}
        onReset={resetView}
        onToggleSpin={() => setAutoSpin((v) => !v)}
      />
    </div>
  )
}
