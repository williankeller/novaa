export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

// Store colors as RGB tuples internally for fast access
const rgbCache = new Map<string, [number, number, number]>();

export function hexToRgb(hex: string): [number, number, number] {
  let cached = rgbCache.get(hex);
  if (cached) return cached;
  if (hex.charAt(0) === '#') {
    cached = [
      parseInt(hex.slice(1, 3), 16),
      parseInt(hex.slice(3, 5), 16),
      parseInt(hex.slice(5, 7), 16),
    ];
  } else {
    const m = hex.match(/(\d+)/g);
    cached = m ? [+m[0], +m[1], +m[2]] as [number, number, number] : [100, 100, 255];
  }
  rgbCache.set(hex, cached);
  return cached;
}

export function rgbString(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  return `${r},${g},${b}`;
}

export function lerpHexColor(c1: string, c2: string, t: number): string {
  const a = hexToRgb(c1);
  const b = hexToRgb(c2);
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  const result = `rgb(${r},${g},${bl})`;
  // Cache the result for subsequent rgbString lookups
  rgbCache.set(result, [r, g, bl]);
  return result;
}

export function noise2D(x: number, y: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
}

export function heartbeat(t: number, speed: number): number {
  const phase = (t * speed) % (Math.PI * 2);
  const beat1 = Math.pow(Math.max(0, Math.sin(phase * 2)), 12);
  const beat2 = Math.pow(Math.max(0, Math.sin(phase * 2 + 1.2)), 12) * 0.6;
  return beat1 + beat2;
}

export function smoothNoise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const n00 = noise2D(ix, iy);
  const n10 = noise2D(ix + 1, iy);
  const n01 = noise2D(ix, iy + 1);
  const n11 = noise2D(ix + 1, iy + 1);
  return lerp(lerp(n00, n10, sx), lerp(n01, n11, sx), sy);
}
