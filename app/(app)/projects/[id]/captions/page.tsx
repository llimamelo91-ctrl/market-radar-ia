import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import CaptionsPanel from "@/components/CaptionsPanel";
export const dynamic = "force-dynamic";

const pick = (rows: any[], sceneId: string) => {
  const l = rows.filter((r) => r.scene_id === sceneId);
  return l.find((r) => r.status === "approved") ?? l[l.length - 1] ?? null;
};
export default async function CaptionsPage({ params }: { params: { id: string } }) {
  const sb = supabaseServer();
  const { data: p } = await sb.from("projects").select("*").eq("id", params.id).maybeSingle();
  if (!p) notFound();
  const back = <Link href={`/projects/${p.id}/audio`} className="text-xs text-zinc-400 hover:text-zinc-200">← Voltar à narração</Link>;
  const { data: scripts } = await sb.from("scripts").select("id").eq("project_id", p.id).eq("approval_status", "approved").order("version", { ascending: false }).limit(1);
  if (!scripts?.[0]) return <div className="space-y-3">{back}<p className="text-sm text-zinc-300">Aprove o roteiro antes de criar as legendas.</p></div>;

  const { data: scenes } = await sb.from("scenes").select("id,scene_number,title,narration_text,duration,caption_cues").eq("script_id", scripts[0].id).order("scene_number");
  const { data: audio } = await sb.from("audio_tracks").select("*").eq("project_id", p.id).order("created_at");
  const { data: imgs } = await sb.from("media_assets").select("*").eq("project_id", p.id).eq("asset_type", "image").order("created_at");

  const chosen = (scenes ?? []).map((s: any) => ({ s, a: pick(audio ?? [], s.id), i: pick(imgs ?? [], s.id) }));
  const paths = chosen.flatMap((c) => [c.a?.storage_path, c.i?.storage_path]).filter(Boolean) as string[];
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await sb.storage.from("project-files").createSignedUrls(paths, 3600);
    (signed ?? []).forEach((x: any) => { if (x.signedUrl && x.path) urls.set(x.path, x.signedUrl); });
  }
  const list = chosen.map(({ s, a, i }) => ({
    ...s, audioUrl: a ? urls.get(a.storage_path) ?? null : null, audioDuration: a?.duration ? Number(a.duration) : null,
    imageUrl: i ? urls.get(i.storage_path) ?? null : null,
  }));
  return (
    <div className="max-w-5xl space-y-6">
      {back}
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Legendas — {p.title || p.topic}</h1>
        <Link href={`/projects/${p.id}/export`} className="btn">Ir para a exportação →</Link>
      </div>
      <CaptionsPanel projectId={p.id} aspect={p.aspect_ratio} initialScenes={list} initialStyle={p.subtitle_style ?? null} />
    </div>
  );
}
