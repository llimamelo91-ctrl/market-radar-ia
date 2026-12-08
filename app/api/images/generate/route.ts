import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { generateImage, ImageError } from "@/lib/providers/image";

export const runtime = "nodejs";
export const maxDuration = 60;
export const dynamic = "force-dynamic";

const fail = (m: string, s: number) => NextResponse.json({ error: m }, { status: s });

export async function POST(req: Request) {
  const sb = supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return fail("Não autenticado.", 401);
  const body: any = await req.json().catch(() => ({}));
  if (typeof body.sceneId !== "string") return fail("Requisição inválida.", 400);
  try {
    const { data: scene } = await sb.from("scenes").select("*").eq("id", body.sceneId).single();
    if (!scene) return fail("Cena não encontrada.", 404);
    if (!scene.visual_prompt?.trim()) return fail("Esta cena não tem prompt de imagem. Escreva um e salve.", 400);
    const { data: project } = await sb.from("projects").select("*").eq("id", scene.project_id).single();
    if (!project) return fail("Projeto não encontrado.", 404);

    let prefix = "";
    if (project.style_preset_id) {
      const { data: preset } = await sb.from("style_presets").select("image_prompt").eq("id", project.style_preset_id).maybeSingle();
      prefix = (preset?.image_prompt ?? "").trim().slice(0, 1200);
    }
    const character = (project.character_description ?? "").trim().slice(0, 600);
    const extra = [character, prefix].filter(Boolean).join(". ");
    const prompt = extra
      ? `${scene.visual_prompt.trim()}. ${extra}. No text, no letters, no watermark.`
      : `${scene.visual_prompt.trim()}. ${project.visual_style ? "Visual style: " + project.visual_style + "." : ""} No text, no letters, no watermark.`;
    const img = await generateImage(prompt);

    const path = `users/${user.id}/projects/${project.id}/images/${scene.id}-${Date.now()}.jpg`;
    const up = await sb.storage.from("project-files").upload(path, img.bytes, { contentType: img.mime });
    if (up.error) return fail("Erro ao salvar a imagem no armazenamento: " + up.error.message, 500);

    const { data: asset, error } = await sb.from("media_assets").insert({
      project_id: project.id, scene_id: scene.id, asset_type: "image", provider: "cloudflare-flux-1-schnell",
      storage_path: path, status: "ready", metadata: { prompt },
    }).select("*").single();
    if (error || !asset) return fail("Erro ao registrar a imagem: " + error?.message, 500);

    if (project.status === "storyboard_created") await sb.from("projects").update({ status: "visuals_generating" }).eq("id", project.id);
    await sb.from("usage_logs").insert({ user_id: user.id, project_id: project.id, service: "cloudflare-workers-ai", operation: "image_generate", estimated_cost: null });

    const { data: signed } = await sb.storage.from("project-files").createSignedUrl(path, 3600);
    return NextResponse.json({ ok: true, asset: { ...asset, url: signed?.signedUrl ?? null } });
  } catch (e: any) {
    if (e instanceof ImageError) return fail(e.message, e.status);
    return fail("Erro interno: " + (e?.message ?? String(e)), 500);
  }
}
