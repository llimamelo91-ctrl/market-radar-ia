// Divisão de uma narração contínua em trechos por cena, feita no navegador.
// Procura as pausas (silêncios) mais próximas da posição esperada, calculada pelo tamanho do texto de cada cena.
export function splitSamples(samples: Float32Array, rate: number, weights: number[]): Float32Array[] {
  const n = weights.length;
  if (n <= 1) return [samples];
  const frame = Math.round(rate * 0.02);
  const nf = Math.floor(samples.length / frame);
  const energy = new Float64Array(nf);
  let maxE = 0;
  for (let f = 0; f < nf; f++) {
    let sum = 0; for (let i = 0; i < frame; i++) { const v = samples[f * frame + i]; sum += v * v; }
    energy[f] = Math.sqrt(sum / frame); if (energy[f] > maxE) maxE = energy[f];
  }
  const thr = Math.max(maxE * 0.03, 0.001);
  let first = 0; while (first < nf && energy[first] <= thr) first++;
  let last = nf - 1; while (last > first && energy[last] <= thr) last--;
  const active = Math.max(1, last - first);
  const total = weights.reduce((a, b) => a + b, 0);
  const win = Math.max(50, Math.round((0.4 * active) / n));
  const cuts: number[] = [0]; let acc = 0;
  for (let i = 0; i < n - 1; i++) {
    acc += weights[i];
    const expected = first + Math.round((active * acc) / total);
    const lo = Math.max(cuts[cuts.length - 1] + 25, expected - win);
    const hi = Math.min(nf - 25, expected + win);
    let best = -1, bestLen = 0, bestDist = Infinity;
    for (let f = lo; f <= hi; ) {
      if (energy[f] < thr) {
        let e = f; while (e + 1 <= hi && energy[e + 1] < thr) e++;
        const len = e - f + 1; const mid = Math.round((f + e) / 2); const dist = Math.abs(mid - expected);
        if (len > bestLen || (len === bestLen && dist < bestDist)) { best = mid; bestLen = len; bestDist = dist; }
        f = e + 1;
      } else f++;
    }
    if (best < 0) { let minE = Infinity; for (let f = lo; f <= hi; f++) if (energy[f] < minE) { minE = energy[f]; best = f; } }
    if (best < 0) best = Math.min(nf - 1, Math.max(lo, expected));
    cuts.push(best);
  }
  const out: Float32Array[] = [];
  for (let i = 0; i < n; i++) {
    const a = i === 0 ? 0 : cuts[i] * frame;
    const b = i === n - 1 ? samples.length : cuts[i + 1] * frame;
    out.push(samples.slice(a, b));
  }
  return out;
}

export function wavBlob(samples: Float32Array, rate: number): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2); const v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) { const s = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true); }
  return new Blob([buf], { type: "audio/wav" });
}
