export interface ParticleData {
  a: number;
  d: number;
  s: number;
  sz: number;
  o: number;
  ph: number;
  tilt: number;
  z: number;
}

export function createParticles(count: number): ParticleData[] {
  const particles: ParticleData[] = [];
  for (let i = 0; i < count; i++) {
    particles.push({
      a: Math.random() * Math.PI * 2,
      d: 0.6 + Math.random() * 1.2,
      s: 0.002 + Math.random() * 0.008,
      sz: 1 + Math.random() * 2.5,
      o: 0.2 + Math.random() * 0.6,
      ph: Math.random() * Math.PI * 2,
      tilt: (Math.random() - 0.5) * 0.6,
      z: Math.random(),
    });
  }
  return particles;
}
