export type RGB = [number, number, number];

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Converts a per-frame easing rate tuned at 60fps into the rate for a frame of
 * `dt` sixtieths of a second, so easing takes the same wall-clock time at any refresh rate.
 */
export function frameRate(rate: number, dt: number): number {
  return 1 - Math.pow(1 - rate, dt);
}

export function hexToRgb(hex: string): RGB {
  return [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
}

/** Eases `from` toward `to` in place. Kept as floats so colors fully converge instead of stalling on rounding. */
export function lerpRgb(from: RGB, to: RGB, t: number): void {
  from[0] += (to[0] - from[0]) * t;
  from[1] += (to[1] - from[1]) * t;
  from[2] += (to[2] - from[2]) * t;
}

export function rgbString(c: RGB): string {
  return `${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])}`;
}
