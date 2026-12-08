import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { generateScript, splitScript, regenerateScene, LlmError } from "@/lib/providers/llm";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

type SB = ReturnType<typeof supabaseServer>;
const fail = (m: string, s: number) => NextResponse.json({ error: m }, { status: s });

export async function POST(req: Request) {
  const sb = supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return fail("Não autenticado.", 401);
  const body: any = await req.json().catch(() => ({}));
  try {
    if (typeof body.sceneId === "string") return await regen(sb, body.sceneId, String(body.instruction ?? ""));
    if (typeof body.projectId === "string") return await gen(sb, user.id, body.projectId);
    return fail("Requisição inválida.", 400);
  } catch (e: any) {
    if (e instanceof LlmError) return fail(e.message, e.status);
    return fail("Erro interno: " + (e?.message ?? String(e)), 500);
  }
}

async function gen(sb: SB, userId: string, projectId: string) {
  const { data: p } = await sb.from("projects").select("*").eq("id", projectId).single();
  if (!p) return fail("Projeto não encontrado.", 404);
  const { data: last } = await sb.from("scripts").select("version,approval_status").eq("project_id", projectId).order("version", { ascending: false }).limit(1);
  if (last?.[0]?.approval_status === "approved") return fail("O roteiro já foi aprovado e não pode ser substituído.", 409);
  const version = (last?.[0]?.version ?? 0) + 1;

  let master = "";
  if (p.style_preset_id) {
    const { data: preset } = await sb.from("style_presets").select("master_prompt").eq("id", p.style_preset_id).maybeSingle();
    master = (preset?.master_prompt ?? "").trim();
  }
  const info = { ...p, master_prompt: master, has_style: !!p.style_preset_id || !!(p.character_description ?? "").trim() };
  const d = (p.own_script ?? "").trim() ? await splitScript(info) : await generateScript(info);
  const { data: sc, error: e1 } = await sb.from("scripts").insert({
    project_id: projectId, version, approval_status: "pending",
    full_text: d.scenes.map((s) => s.narration).join("\n\n"),
    structured_content: { title: d.title, description: d.description, cta: d.cta, notes: d.notes },
  }).select("id").single();
  if (e1 || !sc) return fail("Erro ao salvar o roteiro: " + e1?.message, 500);

  const { error: e2 } = await sb.from("scenes").insert(d.scenes.map((s, i) => ({
    project_id: projectId, script_id: sc.id, scene_number: i + 1, title: s.title, narration_text: s.narration,
    visual_prompt: s.image_prompt, video_prompt: s.video_prompt, visual_description: s.visual_description,
    sfx_suggestion: s.sfx, transition: s.transition, caption: s.caption, duration: s.duration, media_type: s.media_type,
  })));
  if (e2) return fail("Erro ao salvar as cenas: " + e2.message, 500);

  await sb.from("projects").update({ status: "script_awaiting_approval", ...(p.title ? {} : { title: d.title || null }) }).eq("id", projectId);
  await sb.from("usage_logs").insert({ user_id: userId, project_id: projectId, service: "gemini", operation: "script_generate", estimated_cost: null });
  return NextResponse.json({ ok: true });
}

async function regen(sb: SB, sceneId: string, instruction: string) {
  const { data: s } = await sb.from("scenes").select("*").eq("id", sceneId).single();
  if (!s) return fail("Cena não encontrada.", 404);
  const { data: sc } = await sb.from("scripts").select("approval_status").eq("id", s.script_id).single();
  if (sc?.approval_status === "approved") return fail("O roteiro já foi aprovado.", 409);
  const { data: p } = await sb.from("projects").select("*").eq("id", s.project_id).single();
  if (!p) return fail("Projeto não encontrado.", 404);
  const { data: all } = await sb.from("scenes").select("scene_number,title,narration_text").eq("script_id", s.script_id).order("scene_number");

  const own = !!(p.own_script ?? "").trim();
  const d = await regenerateScene(p, s, all ?? [], own ? "Mantenha a narração exatamente como está e altere só os prompts visuais, a descrição visual, o efeito sonoro e a transição. " + instruction : instruction);
  if (own) { d.narration = s.narration_text ?? d.narration; d.duration = Number(s.duration) || d.duration; d.title = s.title ?? d.title; }
  const { data: upd, error } = await sb.from("scenes").update({
    title: d.title, narration_text: d.narration, visual_prompt: d.image_prompt, video_prompt: d.video_prompt,
    visual_description: d.visual_description, sfx_suggestion: d.sfx, transition: d.transition, caption: d.caption,
    duration: d.duration, media_type: d.media_type, approval_status: "pending",
  }).eq("id", sceneId).select("*").single();
  if (error) return fail("Erro ao salvar a cena: " + error.message, 500);
  await sb.from("usage_logs").insert({ user_id: p.user_id, project_id: p.id, service: "gemini", operation: "scene_regenerate", estimated_cost: null });
  return NextResponse.json({ ok: true, scene: upd });
}
