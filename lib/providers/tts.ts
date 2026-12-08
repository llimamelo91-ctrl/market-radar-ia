// Adaptador de narração (Gemini TTS). Para trocar de provedor, reimplemente callTts().
export class TtsError extends Error {
  status: number;
  constructor(message: string, status = 500) { super(message); this.status = status; }
}
export const VOICES = ["Sadaltager", "Aoede"];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function wavFromPcm(pcm: Buffer, rate: number): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// Chama o Gemini TTS. Se o modelo principal estourar a cota (429), tenta o modelo reserva (GEMINI_TTS_FALLBACK_MODEL), que tem cota própria.
async function callTts(text: string, voice: string): Promise<{ data: Buffer; mime: string }> {
  const key = process.env.LLM_API_KEY;
  const primary = process.env.GEMINI_TTS_MODEL;
  if (!key || !primary) throw new TtsError("Narração não configurada: defina LLM_API_KEY e GEMINI_TTS_MODEL nas variáveis da Vercel.", 503);
  if (!VOICES.includes(voice)) throw new TtsError("Voz inválida.", 400);
  const extra = (process.env.GEMINI_TTS_FALLBACK_MODEL ?? "").split(",").map((m) => m.trim());
  const models = [primary, ...extra].filter((m, i, a) => !!m && a.indexOf(m) === i);

  let last: TtsError | null = null;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text }] }],
          generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } },
        }),
      });
      if (r.status === 429) {
        last = new TtsError("O limite gratuito de narração do Gemini foi atingido (a camada gratuita permite poucas chamadas por dia e por minuto). Tente mais tarde ou envie áudio próprio. Nada pago foi utilizado.", 429);
        break; // próximo modelo
      }
      if (r.status === 503 || r.status === 500) {
        last = new TtsError("O Gemini está sobrecarregado no momento (instabilidade temporária). Tente novamente em alguns minutos.", 503);
        await sleep(3000); continue;
      }
      const raw = await r.text();
      let j: any = null;
      try { j = JSON.parse(raw); } catch { /* não-JSON */ }
      if (!r.ok) throw new TtsError(`Erro do Gemini TTS (HTTP ${r.status}): ${(j?.error?.message ?? raw).slice(0, 300)}`, 502);
      const part = (j?.candidates?.[0]?.content?.parts ?? []).find((p: any) => p?.inlineData?.data);
      if (!part) throw new TtsError("O Gemini não retornou áudio (resposta vazia ou bloqueada).", 502);
      return { data: Buffer.from(part.inlineData.data, "base64"), mime: part.inlineData.mimeType || "" };
    }
  }
  throw last ?? new TtsError("Falha ao falar com o Gemini.", 502);
}

export async function generateSpeech(text: string, voice: string): Promise<{ bytes: Buffer; mime: string; ext: string; duration: number | null }> {
  const { data, mime } = await callTts(text, voice);
  if (/wav/i.test(mime)) return { bytes: data, mime: "audio/wav", ext: "wav", duration: null };
  if (/mpeg|mp3/i.test(mime)) return { bytes: data, mime: "audio/mpeg", ext: "mp3", duration: null };
  const rate = Number(/rate=(\d+)/i.exec(mime)?.[1]) || 24000; // PCM 16-bit mono
  return { bytes: wavFromPcm(data, rate), mime: "audio/wav", ext: "wav", duration: Math.round((data.length / (rate * 2)) * 100) / 100 };
}

// Versão para a narração completa: devolve o PCM bruto, para poder dividir por cena.
export async function generateSpeechPcm(text: string, voice: string): Promise<{ pcm: Buffer; rate: number }> {
  const { data, mime } = await callTts(text, voice);
  if (/wav|mpeg|mp3/i.test(mime)) throw new TtsError("O Gemini devolveu o áudio num formato que não permite a divisão automática. Gere cena por cena ou envie áudio próprio.", 502);
  return { pcm: data, rate: Number(/rate=(\d+)/i.exec(mime)?.[1]) || 24000 };
}

// Versão para a narração completa: devolve o áudio inteiro como arquivo (WAV, MP3 ou outro).
// A divisão por cena é feita depois, no navegador, que sabe ler qualquer um desses formatos.
export async function generateSpeechAny(text: string, voice: string): Promise<{ bytes: Buffer; mime: string; ext: string }> {
  const { data, mime } = await callTts(text, voice);
  if (/wav/i.test(mime)) return { bytes: data, mime: "audio/wav", ext: "wav" };
  if (/mpeg|mp3/i.test(mime)) return { bytes: data, mime: "audio/mpeg", ext: "mp3" };
  if (!mime || /L16|pcm/i.test(mime)) {
    const rate = Number(/rate=(\d+)/i.exec(mime)?.[1]) || 24000; // PCM 16-bit mono
    return { bytes: wavFromPcm(data, rate), mime: "audio/wav", ext: "wav" };
  }
  const sub = (mime.split("/")[1] ?? "bin").split(";")[0].replace(/[^a-z0-9]/gi, "") || "bin";
  return { bytes: data, mime: mime.split(";")[0], ext: sub };
}
