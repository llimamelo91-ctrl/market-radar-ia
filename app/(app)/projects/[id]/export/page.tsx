import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import ExportPanel from "@/components/ExportPanel";
export const dynamic = "force-dynamic";

const pick = (rows: any[], sceneId: string) => {
  const l = rows.filter((r) => r.scene_id === sceneId);
  return l.find((r) => r.status === "approved") ?? l[l.length - 1] ?? null;
};
export default async function ExportPage({ params }: { params: { id: string } }) {
  const sb = supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const { data: p } = await sb.from("projects").select("*").eq("id", params.id).maybeSingle();
  if (!p || !user) notFound();
  const back = <Link href={`/projects/${p.id}/captions`} className="text-xs text-zinc-400 hover:text-zinc-200">← Voltar às legendas</Link>;
  const { data: scripts } = await sb.from("scripts").select("id").eq("project_id", p.id).eq("approval_status", "approved").order("version", { ascending: false }).limit(1);
  if (!scripts?.[0]) return <div className="space-y-3">{back}<p className="text-sm text-zinc-300">Aprove o roteiro antes de exportar.</p></div>;

  const { data: scenes } = await sb.from("scenes").select("id,scene_number,duration,media_type,caption_cues").eq("script_id", scripts[0].id).order("scene_number");
  const { data: audio } = await sb.from("audio_tracks").select("*").eq("project_id", p.id).order("created_at");
  const { data: imgs } = await sb.from("media_assets").select("*").eq("project_id", p.id).eq("asset_type", "image").order("created_at");
  const { data: musics } = await sb.from("media_assets").select("*").eq("project_id", p.id).eq("asset_type", "music").order("created_at", { ascending: false }).limit(1);
  const { data: jobs } = await sb.from("render_jobs").select("id,created_at,output_path").eq("project_id", p.id).eq("status", "completed").not("output_path", "is", null).order("created_at", { ascending: false }).limit(10);

  const chosen = (scenes ?? []).map((s: any) => ({ s, a: pick(audio ?? [], s.id), i: pick(imgs ?? [], s.id) }));
  const paths = [...chosen.flatMap((c) => [c.a?.storage_path, c.i?.storage_path]), musics?.[0]?.storage_path, ...(jobs ?? []).map((j: any) => j.output_path)].filter(Boolean) as string[];
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed } = await sb.storage.from("project-files").createSignedUrls(paths, 3600);
    (signed ?? []).forEach((x: any) => { if (x.signedUrl && x.path) urls.set(x.path, x.signedUrl); });
  }
  const list = chosen.map(({ s, a, i }) => ({
    id: s.id, scene_number: s.scene_number, duration: Number(s.duration), media_type: s.media_type, caption_cues: s.caption_cues ?? null,
    imageUrl: i ? urls.get(i.storage_path) ?? null : null, imageApproved: i?.status === "approved",
    audioUrl: a ? urls.get(a.storage_path) ?? null : null, audioDuration: a?.duration ? Number(a.duration) : null, audioApproved: a?.status === "approved",
  }));
  const m = musics?.[0];
  const music = m ? { id: m.id, path: m.storage_path, url: urls.get(m.storage_path) ?? null, name: m.metadata?.filename ?? "música" } : null;
  const history = (jobs ?? []).map((j: any) => ({ id: j.id, created_at: j.created_at, url: urls.get(j.output_path) ?? null }));
  return (
    <div className="max-w-4xl space-y-6">
      {back}
      <h1 className="text-2xl font-semibold">Exportar vídeo — {p.title || p.topic}</h1>
      <ExportPanel projectId={p.id} userId={user.id} title={p.title || "video"} aspect={p.aspect_ratio} resolution={p.resolution} scenes={list} music={music} style={p.subtitle_style ?? null} history={history} />
    </div>
  );
}
