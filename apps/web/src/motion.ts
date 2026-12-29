import 'react'

declare module 'react' {
  interface CSSProperties {
    [name: `--${string}`]: string | number
  }
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Shows an element travelling from where it (or its source) was to where it is now. */
export function fly(element: HTMLElement, from: DOMRect) {
  if (still()) return
  const to = element.getBoundingClientRect()
  element.animate(
    [
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) rotate(-3deg)`, zIndex: 5, boxShadow: '0 24px 50px -18px #06205e88' },
      { transform: 'none', zIndex: 5, boxShadow: '0 0 0 0 #06205e00' },
    ],
    { duration: 620, easing: 'cubic-bezier(.2,.9,.2,1)' },
  )
}

/** A new page settles in. It can be used straight away, so nobody waits for it. */
export function arrive(element: HTMLElement | null) {
  if (element && !still()) element.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.2,1)' })
}
