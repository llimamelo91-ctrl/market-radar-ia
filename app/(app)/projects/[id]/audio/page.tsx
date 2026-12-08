import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import AudioPanel from "@/components/AudioPanel";
export const dynamic = "force-dynamic";
export default async function AudioPage({ params }: { params: { id: string } }) {
  const sb = supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const { data: p } = await sb.from("projects").select("*").eq("id", params.id).maybeSingle();
  if (!p || !user) notFound();
  const { data: scripts } = await sb.from("scripts").select("*").eq("project_id", p.id).eq("approval_status", "approved").order("version", { ascending: false }).limit(1);
  const script = scripts?.[0];
  const back = <Link href={`/projects/${p.id}`} className="text-xs text-zinc-400 hover:text-zinc-200">← Voltar ao projeto</Link>;
  if (!script) return <div className="space-y-3">{back}<p className="text-sm text-zinc-300">Aprove o roteiro antes de criar a narração.</p></div>;

  const { data: scenes } = await sb.from("scenes").select("id,scene_number,title,narration_text,duration,caption_cues").eq("script_id", script.id).order("scene_number");
  const { data: rows } = await sb.from("audio_tracks").select("*").eq("project_id", p.id).order("created_at");
  const paths = (rows ?? []).map((r: any) => r.storage_path).filter(Boolean);
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await sb.storage.from("project-files").createSignedUrls(paths, 3600);
    (signed ?? []).forEach((s: any) => { if (s.signedUrl && s.path) urls.set(s.path, s.signedUrl); });
  }
  const tracks = (rows ?? []).map((r: any) => ({ ...r, url: urls.get(r.storage_path) ?? null }));
  return (
    <div className="max-w-4xl space-y-6">
      {back}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Narração — {p.title || p.topic}</h1>
        <Link href={`/projects/${p.id}/captions`} className="btn">Ir para as legendas →</Link>
      </div>
      <p className="text-sm text-zinc-400">O texto de cada cena vem do storyboard. Para alterar o texto, edite no projeto e volte aqui.</p>
      <AudioPanel projectId={p.id} userId={user.id} initialScenes={scenes ?? []} initialTracks={tracks} />
    </div>
  );
}
