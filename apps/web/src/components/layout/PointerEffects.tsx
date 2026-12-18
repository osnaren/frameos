import { useEffect, useState } from 'react'

import gsap from 'gsap'

const MAGNETIC_SELECTOR = '.home-action, [data-magnetic]'
const TILT_SELECTOR = '[data-tilt]'

/** How far a magnetic element follows the pointer, and its hard limit in px. */
const MAGNETIC_STRENGTH = 0.32
const MAGNETIC_MAX = 12
/** Peak tilt in degrees, like a print catching the light. */
const TILT_MAX = 5

type Effect = {
  move: (event: PointerEvent) => void
  release: () => void
}

/**
 * Pointer-driven hover physics, delegated from the document so any element
 * rendered later (route changes, filters) picks them up with no re-binding:
 *
 * - `.home-action` and `[data-magnetic]` ease toward the pointer and spring back.
 * - `[data-tilt]` leans in 3D toward the pointer.
 *
 * GSAP owns `transform` on these elements only while the pointer is over them
 * and hands it back to CSS on leave. Inert on touch/coarse pointers and under
 * reduced motion, so markup can opt in unconditionally.
 */
/** True while a fine pointer is in use and motion is welcome; follows live changes. */
function usePointerEffectsEnabled() {
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    const fine = window.matchMedia('(pointer: fine)')
    const update = () => setEnabled(!reduced.matches && fine.matches)
    update()
    reduced.addEventListener('change', update)
    fine.addEventListener('change', update)
    return () => {
      reduced.removeEventListener('change', update)
      fine.removeEventListener('change', update)
    }
  }, [])

  return enabled
}

export function PointerEffects() {
  const enabled = usePointerEffectsEnabled()

  useEffect(() => {
    if (!enabled) {
      return
    }

    const effects = new Map<HTMLElement, Effect>()

    const magnetic = (el: HTMLElement): Effect => {
      el.style.transitionProperty = 'background-color, color, border-color, opacity, box-shadow'
      const setX = gsap.quickTo(el, 'x', { duration: 0.5, ease: 'power3' })
      const setY = gsap.quickTo(el, 'y', { duration: 0.5, ease: 'power3' })
      return {
        move(event) {
          const rect = el.getBoundingClientRect()
          const clamp = gsap.utils.clamp(-MAGNETIC_MAX, MAGNETIC_MAX)
          setX(clamp((event.clientX - (rect.left + rect.width / 2)) * MAGNETIC_STRENGTH))
          setY(clamp((event.clientY - (rect.top + rect.height / 2)) * MAGNETIC_STRENGTH))
        },
        release() {
          gsap.to(el, {
            x: 0,
            y: 0,
            duration: 0.6,
            ease: 'elastic.out(1, 0.5)',
            onComplete: () => {
              gsap.set(el, { clearProps: 'transform' })
              el.style.transitionProperty = ''
            },
          })
        },
      }
    }

    const tilt = (el: HTMLElement): Effect => {
      el.style.transitionProperty = 'background-color, color, border-color, opacity, box-shadow'
      gsap.set(el, { transformPerspective: 800, transformOrigin: 'center' })
      const setRotateX = gsap.quickTo(el, 'rotationX', { duration: 0.6, ease: 'power3' })
      const setRotateY = gsap.quickTo(el, 'rotationY', { duration: 0.6, ease: 'power3' })
      const setScale = gsap.quickTo(el, 'scale', { duration: 0.5, ease: 'power2' })
      return {
        move(event) {
          const rect = el.getBoundingClientRect()
          const px = (event.clientX - rect.left) / rect.width - 0.5
          const py = (event.clientY - rect.top) / rect.height - 0.5
          setRotateY(px * TILT_MAX * 2)
          setRotateX(py * -TILT_MAX * 2)
          setScale(1.02)
        },
        release() {
          gsap.to(el, {
            rotationX: 0,
            rotationY: 0,
            scale: 1,
            duration: 0.6,
            ease: 'power3.out',
            onComplete: () => {
              gsap.set(el, { clearProps: 'transform' })
              el.style.transitionProperty = ''
            },
          })
        },
      }
    }

    const release = (el: HTMLElement) => {
      const effect = effects.get(el)
      if (!effect) return
      effects.delete(el)
      gsap.killTweensOf(el)
      effect.release()
    }

    const handleOver = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) return
      const targets: Array<[HTMLElement | null, (el: HTMLElement) => Effect]> = [
        [event.target.closest<HTMLElement>(MAGNETIC_SELECTOR), magnetic],
        [event.target.closest<HTMLElement>(TILT_SELECTOR), tilt],
      ]
      for (const [el, create] of targets) {
        if (el && !effects.has(el)) {
          gsap.killTweensOf(el)
          effects.set(el, create(el))
        }
      }
    }

    const handleMove = (event: PointerEvent) => {
      for (const effect of effects.values()) effect.move(event)
    }

    const handleOut = (event: PointerEvent) => {
      const related = event.relatedTarget instanceof Node ? event.relatedTarget : null
      for (const el of effects.keys()) {
        if (!related || !el.contains(related)) release(el)
      }
    }

    // A route change can unmount an element mid-hover; drop it quietly.
    const sweep = () => {
      for (const el of effects.keys()) {
        if (!el.isConnected) effects.delete(el)
      }
    }

    document.addEventListener('pointerover', handleOver, { passive: true })
    document.addEventListener('pointermove', handleMove, { passive: true })
    document.addEventListener('pointerout', handleOut, { passive: true })
    const sweeper = window.setInterval(sweep, 2000)

    return () => {
      document.removeEventListener('pointerover', handleOver)
      document.removeEventListener('pointermove', handleMove)
      document.removeEventListener('pointerout', handleOut)
      window.clearInterval(sweeper)
      // Turned off (or unmounted) mid-hover: settle at once rather than spring back.
      for (const el of effects.keys()) {
        gsap.killTweensOf(el)
        gsap.set(el, { clearProps: 'transform' })
        el.style.transitionProperty = ''
      }
      effects.clear()
    }
  }, [enabled])

  return null
}
