// Adaptador de geração de imagens (Cloudflare Workers AI). Para trocar de provedor, reimplemente generateImage().
export class ImageError extends Error {
  status: number;
  constructor(message: string, status = 500) { super(message); this.status = status; }
}

export async function generateImage(prompt: string): Promise<{ bytes: Buffer; mime: string }> {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const token = process.env.CLOUDFLARE_API_TOKEN;
  if (!account || !token) throw new ImageError("Cloudflare não configurado: defina CLOUDFLARE_ACCOUNT_ID e CLOUDFLARE_API_TOKEN nas variáveis da Vercel.", 503);
  const model = process.env.IMAGE_MODEL || "@cf/black-forest-labs/flux-1-schnell";
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: prompt.slice(0, 2000), steps: 4 }),
  });
  const txt = await r.text();
  let j: any = null;
  try { j = JSON.parse(txt); } catch { /* resposta não-JSON */ }
  if (!r.ok || j?.success === false) {
    const errs: any[] = Array.isArray(j?.errors) ? j.errors : [];
    const detail = errs.map((e) => `${e?.code ?? ""} ${e?.message ?? ""}`.trim()).join("; ") || txt.slice(0, 300);
    const quota = r.status === 429 || errs.some((e) => e?.code === 4006) || /daily free allocation/i.test(detail);
    if (errs.some((e) => e?.code === 8007) || /NSFW/i.test(detail)) {
      throw new ImageError("O filtro de conteúdo do Cloudflare recusou o prompt desta cena (alarmes falsos são comuns). Reescreva o prompt de imagem com palavras mais neutras, sem termos sobre corpo, pele, sangue, violência ou nudez, e tente de novo.", 422);
    }
    if (quota) throw new ImageError(`O limite diário gratuito do Cloudflare foi atingido (${detail}). Tente depois que a cota renovar (00:00 UTC). Nada pago foi utilizado.`, 429);
    throw new ImageError(`Erro do Cloudflare (HTTP ${r.status}): ${detail}`, 502);
  }
  if (!j) throw new ImageError("Resposta inválida do Cloudflare.", 502);
  const b64: string | undefined = j?.result?.image;
  if (!b64) throw new ImageError("O Cloudflare não retornou uma imagem.", 502);
  return { bytes: Buffer.from(b64, "base64"), mime: "image/jpeg" };
}
