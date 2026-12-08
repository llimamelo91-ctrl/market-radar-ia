// Remoção de pausas longas de uma narração, feita no navegador.
// Silêncios maiores que "maxPause" são encurtados para esse valor; o começo e o fim do áudio ficam enxutos.
export type Seg = { from: number; to: number; at: number }; // trecho mantido: início/fim no áudio original e início no novo (segundos)

export function trimSilence(x: Float32Array, rate: number, maxPause: number): { out: Float32Array; segs: Seg[] } {
  const frame = Math.max(1, Math.round(rate * 0.01)); // quadros de 10 ms
  const nf = Math.floor(x.length / frame);
  if (nf < 20) return { out: x, segs: [{ from: 0, to: x.length / rate, at: 0 }] };
  const e = new Float32Array(nf);
  for (let f = 0; f < nf; f++) { let s = 0; for (let i = 0; i < frame; i++) { const v = x[f * frame + i]; s += v * v; } e[f] = Math.sqrt(s / frame); }
  const sorted = Float32Array.from(e).sort();
  const p90 = sorted[Math.floor(nf * 0.9)];
  const thr = Math.max(p90 * 0.08, 0.002); // silêncio = bem abaixo do nível da fala
  const keep = new Uint8Array(nf).fill(1);
  const side = Math.round(maxPause / 2 / 0.01);      // quanto fica de cada lado do corte
  const minRun = Math.round((maxPause + 0.05) / 0.01); // só corta pausas maiores que isso
  const edgeStart = 10, edgeEnd = 15;                // 0,10 s no começo e 0,15 s no fim
  let f = 0;
  while (f < nf) {
    if (e[f] < thr) {
      let g = f; while (g + 1 < nf && e[g + 1] < thr) g++;
      const len = g - f + 1;
      if (f === 0 && len > edgeStart) { for (let k = 0; k < len - edgeStart; k++) keep[f + k] = 0; }
      else if (g === nf - 1 && len > edgeEnd) { for (let k = edgeEnd; k < len; k++) keep[f + k] = 0; }
      else if (len >= minRun && len > 2 * side) { for (let k = side; k < len - side; k++) keep[f + k] = 0; }
      f = g + 1;
    } else f++;
  }
  const segs: Seg[] = []; const parts: Float32Array[] = []; let at = 0; let i = 0; const fade = Math.round(rate * 0.002);
  while (i < nf) {
    if (keep[i]) {
      let g = i; while (g + 1 < nf && keep[g + 1]) g++;
      const a = i * frame; const b = g === nf - 1 ? x.length : (g + 1) * frame;
      const part = x.slice(a, b);
      for (let k = 0; k < fade && k < part.length; k++) { const m = k / fade; part[k] *= m; part[part.length - 1 - k] *= m; }
      segs.push({ from: a / rate, to: b / rate, at }); parts.push(part); at += part.length / rate; i = g + 1;
    } else i++;
  }
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Float32Array(total); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return { out, segs };
}

// Converte um instante do áudio original para o instante equivalente no áudio sem as pausas.
export function remapTime(segs: Seg[], t: number): number {
  for (const s of segs) { if (t < s.from) return s.at; if (t < s.to) return s.at + (t - s.from); }
  const l = segs[segs.length - 1]; return l ? l.at + (l.to - l.from) : t;
}
