/** What the orb reads each frame to react to sound. */
export interface AudioAnalyser {
  /** RMS loudness, 0–1. */
  getAmplitude: () => number;
  /** Spectral balance, 0 (bass-heavy) to 1 (treble-heavy). Uses the data read by getAmplitude. */
  getFrequency: () => number;
}

export function rms(data: Uint8Array): number {
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i] / 255;
    sum += v * v;
  }
  return data.length ? Math.sqrt(sum / data.length) : 0;
}

export function spectralBalance(data: Uint8Array): number {
  const third = Math.floor(data.length / 3);
  let low = 0;
  let mid = 0;
  let high = 0;
  for (let i = 0; i < third; i++) low += data[i];
  for (let i = third; i < third * 2; i++) mid += data[i];
  for (let i = third * 2; i < data.length; i++) high += data[i];
  const total = low + mid + high;
  return total === 0 ? 0 : (mid * 0.5 + high) / total;
}

export function createAnalyser(node: AnalyserNode): AudioAnalyser {
  const data = new Uint8Array(node.frequencyBinCount);
  return {
    getAmplitude: () => {
      node.getByteFrequencyData(data);
      return rms(data);
    },
    getFrequency: () => spectralBalance(data),
  };
}
