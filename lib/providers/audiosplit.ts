// Divide uma narração contínua (PCM 16-bit mono) em trechos, um por cena.
// Os pontos de corte são procurados nas pausas (silêncios) mais próximas da posição esperada,
// calculada pela proporção do tamanho do texto de cada cena. É uma estimativa: confira os cortes ouvindo.
export function splitPcm(pcm: Buffer, rate: number, weights: number[]): Buffer[] {
  const n = weights.length;
  if (n <= 1) return [pcm];
  const frame = Math.round(rate * 0.02); // quadros de 20 ms
  const nf = Math.floor(pcm.length / 2 / frame);
  const energy = new Float64Array(nf);
  let maxE = 0;
  for (let f = 0; f < nf; f++) {
    let sum = 0;
    for (let i = 0; i < frame; i++) { const v = pcm.readInt16LE((f * frame + i) * 2); sum += v * v; }
    energy[f] = Math.sqrt(sum / frame); if (energy[f] > maxE) maxE = energy[f];
  }
  const thr = Math.max(maxE * 0.03, 30);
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
    if (best < 0) { // sem pausa na janela: usa o ponto de menor energia
      let minE = Infinity;
      for (let f = lo; f <= hi; f++) if (energy[f] < minE) { minE = energy[f]; best = f; }
    }
    if (best < 0) best = Math.min(nf - 1, Math.max(lo, expected));
    cuts.push(best);
  }
  const out: Buffer[] = [];
  for (let i = 0; i < n; i++) {
    const a = i === 0 ? 0 : cuts[i] * frame * 2;
    const b = i === n - 1 ? pcm.length : cuts[i + 1] * frame * 2;
    out.push(pcm.subarray(a, b));
  }
  return out;
}
