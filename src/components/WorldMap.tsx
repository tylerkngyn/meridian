import { Component, lazy, Suspense, type ReactNode } from 'react'
import type { MapProjection } from '../lib/mapTheme'
import { FlatMapView } from './FlatMapView'
import type { MapViewProps } from './mapTypes'

const GlobeView = lazy(() => import('./GlobeView').then((module) => ({ default: module.GlobeView })))

interface WorldMapProps extends MapViewProps {
  projection: MapProjection
}

class GlobeBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

export function WorldMap({ projection, ...props }: WorldMapProps) {
  if (projection === 'map') return <FlatMapView {...props} />

  return (
    <GlobeBoundary fallback={
      <div className="map-fallback">
        <FlatMapView {...props} />
        <p className="map-status map-status--notice" role="status">3D view unavailable. Showing the 2D map.</p>
      </div>
    }>
      <Suspense fallback={<div className="map-status" role="status">Loading globe…</div>}>
        <GlobeView {...props} />
      </Suspense>
    </GlobeBoundary>
  )
}
