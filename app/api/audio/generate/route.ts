import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { generateSpeech, TtsError } from "@/lib/providers/tts";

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
    const text = (scene.narration_text ?? "").trim();
    if (!text) return fail("Esta cena não tem texto de narração.", 400);
    const voice = typeof body.voice === "string" ? body.voice : "Sadaltager";

    const a = await generateSpeech(text, voice);
    const path = `users/${user.id}/projects/${scene.project_id}/audio/${scene.id}-${Date.now()}.${a.ext}`;
    const up = await sb.storage.from("project-files").upload(path, a.bytes, { contentType: a.mime });
    if (up.error) return fail("Erro ao salvar o áudio no armazenamento: " + up.error.message, 500);

    const { data: track, error } = await sb.from("audio_tracks").insert({
      project_id: scene.project_id, scene_id: scene.id, provider: "gemini-tts", voice, storage_path: path, duration: a.duration, status: "ready",
    }).select("*").single();
    if (error || !track) return fail("Erro ao registrar o áudio: " + error?.message, 500);

    await sb.from("projects").update({ status: "audio_generated" }).eq("id", scene.project_id).in("status", ["storyboard_created", "visuals_generating", "visuals_awaiting_approval"]);
    await sb.from("usage_logs").insert({ user_id: user.id, project_id: scene.project_id, service: "gemini-tts", operation: "audio_generate", estimated_cost: null });

    const { data: signed } = await sb.storage.from("project-files").createSignedUrl(path, 3600);
    return NextResponse.json({ ok: true, track: { ...track, url: signed?.signedUrl ?? null } });
  } catch (e: any) {
    if (e instanceof TtsError) return fail(e.message, e.status);
    return fail("Erro interno: " + (e?.message ?? String(e)), 500);
  }
}
