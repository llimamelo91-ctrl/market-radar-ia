// Adaptador de IA para roteiros. Para trocar de provedor, implemente call() para outro serviço.
export type SceneDraft = {
  title: string; narration: string; duration: number; visual_description: string;
  image_prompt: string; video_prompt: string; media_type: "image" | "animated_image" | "video";
  sfx: string; transition: string; caption: string;
};
export type ScriptDraft = { title: string; description: string; cta: string; notes: string; scenes: SceneDraft[] };
export type ProjectInfo = { master_prompt?: string | null; has_style?: boolean; character_description?: string | null; own_script?: string | null; topic: string; content_type?: string | null; visual_style?: string | null; tone?: string | null; target_duration: number; aspect_ratio: string };

export class LlmError extends Error {
  status: number;
  constructor(message: string, status = 500) { super(message); this.status = status; }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(system: string, user: string): Promise<string> {
  const key = process.env.LLM_API_KEY;
  const primary = process.env.GEMINI_MODEL;
  if (!key || !primary) throw new LlmError("Gemini não configurado: defina LLM_API_KEY e GEMINI_MODEL nas variáveis da Vercel.", 503);
  // Modelo reserva opcional: usado se o principal estiver sobrecarregado.
  const models = [primary, process.env.GEMINI_FALLBACK_MODEL].filter((m): m is string => !!m);
  let busy: LlmError | null = null;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.8 },
        }),
      });
      if (r.status === 429) throw new LlmError("O limite gratuito do Gemini foi atingido. Tente novamente mais tarde. Nada pago foi utilizado.", 429);
      if (r.status === 503 || r.status === 500) {
        busy = new LlmError("O Gemini está sobrecarregado no momento (instabilidade temporária do Google). Tente novamente em alguns minutos.", 503);
        await sleep(3000);
        continue;
      }
      if (!r.ok) throw new LlmError(`Erro do Gemini (${r.status}): ${(await r.text()).slice(0, 300)}`, 502);
      const j: any = await r.json();
      const text: string = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? "").join("");
      if (!text) throw new LlmError("O Gemini não retornou texto (resposta vazia ou bloqueada).", 502);
      return text;
    }
  }
  throw busy ?? new LlmError("Falha ao falar com o Gemini.", 502);
}

function parse(text: string): any {
  const clean = text.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try { return JSON.parse(clean); } catch { throw new LlmError("A IA devolveu um JSON inválido. Tente gerar novamente.", 502); }
}
const str = (v: any): string => (typeof v === "string" ? v : "");
function scene(x: any): SceneDraft {
  const mt = ["image", "animated_image", "video"].includes(x?.media_type) ? x.media_type : "animated_image";
  return {
    title: str(x?.title), narration: str(x?.narration), duration: Math.max(2, Number(x?.duration) || 5),
    visual_description: str(x?.visual_description), image_prompt: str(x?.image_prompt), video_prompt: str(x?.video_prompt),
    media_type: mt, sfx: str(x?.sfx), transition: str(x?.transition), caption: str(x?.caption),
  };
}

const RULES = `Você é roteirista e diretor criativo de vídeos curtos em português do Brasil.
Regras: não invente fatos, datas, estatísticas, nomes ou referências. Se não tiver certeza de algo, não afirme como fato.
No campo "notes", separe com os rótulos "CONFIRMADO:", "HIPÓTESE:" e "ESPECULAÇÃO:" o que é fato bem estabelecido, o que é hipótese e o que é especulação, e liste o que o usuário deve verificar.
Os prompts de imagem e vídeo devem ser descritivos, em inglês, sem texto escrito na imagem e sem pessoas reais identificáveis.
Responda SOMENTE com JSON válido.`;

export async function generateScript(p: ProjectInfo): Promise<ScriptDraft> {
  const n = Math.max(3, Math.round(p.target_duration / 6));
  const user = `Tema: ${p.topic}
Tipo: ${p.content_type ?? "livre"} | Estilo visual: ${p.visual_style ?? "livre"} | Tom: ${p.tone ?? "livre"}
Formato: ${p.aspect_ratio} | Duração alvo: ${p.target_duration} segundos (cerca de ${n} cenas; a soma das durações deve ficar próxima disso).
Estrutura: gancho inicial forte, introdução, desenvolvimento com progressão, conclusão e chamada para ação (CTA) na última cena. Narração natural e envolvente.
${p.has_style ? "Os prompts de imagem devem descrever apenas a cena, o cenário e a ação do personagem principal; a aparência do personagem e o estilo visual são acrescentados automaticamente depois, então não os descreva." : ""}
${p.master_prompt ? "Instruções do criador (siga com prioridade):\n" + p.master_prompt : ""}
${p.character_description ? "Personagens do vídeo (descrição fixa; use-os nas cenas e descreva só as ações deles):\n" + p.character_description : ""}
JSON: {"title":"","description":"","cta":"","notes":"","scenes":[{"title":"","narration":"","duration":5,"visual_description":"","image_prompt":"","video_prompt":"","media_type":"image|animated_image|video","sfx":"","transition":"","caption":""}]}`;
  const j = parse(await call(RULES, user));
  const scenes = Array.isArray(j?.scenes) ? j.scenes.map(scene).filter((s: SceneDraft) => s.narration) : [];
  if (!scenes.length) throw new LlmError("A IA não devolveu cenas válidas. Tente gerar novamente.", 502);
  return { title: str(j.title), description: str(j.description), cta: str(j.cta), notes: str(j.notes), scenes };
}

export async function regenerateScene(
  p: ProjectInfo,
  current: { scene_number: number; title: string | null; narration_text: string | null },
  all: { scene_number: number; title: string | null; narration_text: string | null }[],
  instruction: string
): Promise<SceneDraft> {
  const ctx = all.map((s) => `${s.scene_number}. ${s.title ?? ""}: ${s.narration_text ?? ""}`).join("\n");
  const user = `Tema: ${p.topic} | Tom: ${p.tone ?? "livre"} | Estilo visual: ${p.visual_style ?? "livre"}
Roteiro atual (contexto):
${ctx}
Reescreva SOMENTE a cena ${current.scene_number}, mantendo coerência com as outras e duração parecida.
${instruction ? "Instrução do usuário: " + instruction : "Crie uma alternativa melhor."}
JSON: {"title":"","narration":"","duration":5,"visual_description":"","image_prompt":"","video_prompt":"","media_type":"image|animated_image|video","sfx":"","transition":"","caption":""}`;
  const s = scene(parse(await call(RULES, user)));
  if (!s.narration) throw new LlmError("A IA não devolveu uma cena válida. Tente novamente.", 502);
  return s;
}

// Analisa o roteiro escrito pelo criador e o divide em cenas, sem alterar a narração.
export async function splitScript(p: ProjectInfo): Promise<ScriptDraft> {
  const raw = (p.own_script ?? "").trim();
  if (!raw) throw new LlmError("O roteiro está vazio.", 400);
  if (raw.length > 6000) throw new LlmError("O roteiro é muito longo para uma única análise (máximo de 6.000 caracteres). Divida em partes.", 400);
  const user = `O criador escreveu o roteiro abaixo. NÃO reescreva, NÃO resuma e NÃO acrescente falas: a "narration" de cada cena deve ser um trecho do texto do criador, copiado exatamente e em ordem, sem omitir nenhuma parte. Divida em cenas coerentes (uma ideia visual por cena, em geral de 1 a 3 frases). Estime "duration" em segundos pela quantidade de palavras (cerca de 2,5 palavras por segundo), arredondando para cima. Se o texto tiver títulos, marcações como [CENA] ou indicações visuais entre colchetes ou parênteses, use-as para orientar os prompts visuais, mas não as inclua na narração.
Tema: ${p.topic} | Tipo: ${p.content_type ?? "livre"} | Estilo visual: ${p.visual_style ?? "livre"} | Tom: ${p.tone ?? "livre"} | Formato: ${p.aspect_ratio}
${p.has_style ? "Os prompts de imagem devem descrever apenas a cena, o cenário e a ação do personagem principal; a aparência do personagem e o estilo visual são acrescentados automaticamente depois, então não os descreva." : ""}
${p.master_prompt ? "Instruções do criador (siga com prioridade):\n" + p.master_prompt : ""}
${p.character_description ? "Personagens do vídeo (descrição fixa; use-os nas cenas e descreva só as ações deles):\n" + p.character_description : ""}
Para cada cena crie também: título curto, visual_description, image_prompt (inglês), video_prompt (inglês), media_type, sfx, transition e caption (frase curta de destaque). Em "title", "description" e "cta" do vídeo, aproveite o que existir no texto do criador. Em "notes", liste o que o criador deve verificar (fatos, datas e números citados).
ROTEIRO DO CRIADOR:
"""
${raw}
"""
JSON: {"title":"","description":"","cta":"","notes":"","scenes":[{"title":"","narration":"","duration":5,"visual_description":"","image_prompt":"","video_prompt":"","media_type":"image|animated_image|video","sfx":"","transition":"","caption":""}]}`;
  const j = parse(await call(RULES, user));
  const scenes = Array.isArray(j?.scenes) ? j.scenes.map(scene).filter((s: SceneDraft) => s.narration) : [];
  if (!scenes.length) throw new LlmError("A IA não devolveu cenas válidas. Tente de novo.", 502);
  const norm = (t: string) => t.replace(/\[[^\]]*\]|\([^)]*\)/g, "").replace(/\s+/g, "").toLowerCase();
  const got = norm(scenes.map((s: SceneDraft) => s.narration).join(" ")); const want = norm(raw);
  if (want.length && got.length < want.length * 0.7) throw new LlmError("A IA resumiu ou omitiu partes do seu roteiro. Analise de novo.", 502);
  return { title: str(j.title), description: str(j.description), cta: str(j.cta), notes: str(j.notes), scenes };
}
