import { useEffect, useRef, useState } from 'react'
import { COUNTRY_POLYGONS } from '../data/countryCatalog'
export type { CountryPolygon } from '../data/countryCatalog'

/** Geometry is immutable catalog data, shared by both renderers and search. */
export function useCountryPolygons() {
  return COUNTRY_POLYGONS
}

export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })

  useEffect(() => {
    const el = ref.current
    if (!el) return

    const update = (nextWidth: number, nextHeight: number) => {
      // Ignore collapsed measurements so a briefly-hidden stage does not
      // destroy an in-memory WebGL/SVG world.
      if (nextWidth < 8 || nextHeight < 8) return
      setSize((prev) =>
        prev.width === nextWidth && prev.height === nextHeight
          ? prev
          : { width: nextWidth, height: nextHeight },
      )
    }

    const read = () => {
      const rect = el.getBoundingClientRect()
      update(Math.floor(rect.width), Math.floor(rect.height))
    }

    read()
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (!entry) return
      const box = entry.contentBoxSize?.[0]
      if (box) {
        update(Math.floor(box.inlineSize), Math.floor(box.blockSize))
        return
      }
      update(
        Math.floor(entry.contentRect.width),
        Math.floor(entry.contentRect.height),
      )
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return { ref, size }
}
