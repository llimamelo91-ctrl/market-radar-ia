import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { generateSpeechAny, TtsError } from "@/lib/providers/tts";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";
const fail = (m: string, s: number) => NextResponse.json({ error: m }, { status: s });

// Gera a narração de várias cenas com UMA chamada ao Gemini. O áudio inteiro fica guardado provisoriamente
// no Storage; quem divide por cena e salva é o navegador (que lê qualquer formato de áudio).
export async function POST(req: Request) {
  const sb = supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return fail("Não autenticado.", 401);
  const body: any = await req.json().catch(() => ({}));
  const ids: string[] = Array.isArray(body.sceneIds) ? body.sceneIds.filter((x: any) => typeof x === "string") : [];
  if (!ids.length) return fail("Nenhuma cena selecionada.", 400);
  const voice = typeof body.voice === "string" ? body.voice : "Sadaltager";
  try {
    const { data: rows } = await sb.from("scenes").select("*").in("id", ids).order("scene_number");
    const scenes = (rows ?? []).filter((s: any) => (s.narration_text ?? "").trim());
    if (!scenes.length) return fail("As cenas selecionadas não têm texto de narração.", 400);
    if (new Set(scenes.map((s: any) => s.project_id)).size !== 1) return fail("As cenas precisam ser do mesmo projeto.", 400);
    const text = scenes.map((s: any) => String(s.narration_text).trim()).join("\n\n");
    if (text.length > 6000) return fail("O texto total é muito longo para uma única chamada. Gere por cena ou em partes menores.", 400);
    const projectId: string = scenes[0].project_id;

    const a = await generateSpeechAny(text, voice);
    const path = `users/${user.id}/projects/${projectId}/audio/full-${Date.now()}.${a.ext}`;
    const up = await sb.storage.from("project-files").upload(path, a.bytes, { contentType: a.mime });
    if (up.error) return fail("Erro ao guardar o áudio: " + up.error.message, 500);
    await sb.from("usage_logs").insert({ user_id: user.id, project_id: projectId, service: "gemini-tts", operation: "audio_generate_full", estimated_cost: null });

    const { data: signed } = await sb.storage.from("project-files").createSignedUrl(path, 900);
    if (!signed?.signedUrl) return fail("Não foi possível acessar o áudio gerado.", 500);
    return NextResponse.json({ ok: true, fullUrl: signed.signedUrl, fullPath: path, sceneIds: scenes.map((s: any) => s.id) });
  } catch (e: any) {
    if (e instanceof TtsError) return fail(e.message, e.status);
    return fail("Erro interno: " + (e?.message ?? String(e)), 500);
  }
}
