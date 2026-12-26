const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** Return whether the user agent has requested reduced motion. */
export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

/** Keep focus-follow scrolling smooth by default, but never animate it for reduced motion. */
export function getScrollBehavior(): ScrollBehavior {
  return prefersReducedMotion() ? 'auto' : 'smooth';
}

/** Disable decorative transitions while retaining the underlying state updates. */
export function getMotionTransition(defaultTransition: string): string {
  return prefersReducedMotion() ? 'none' : defaultTransition;
}
