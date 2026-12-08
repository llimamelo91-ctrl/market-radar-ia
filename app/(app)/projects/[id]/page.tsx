import Link from "next/link";
import { notFound } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { STATUS } from "@/lib/status";
import ScriptPanel from "@/components/ScriptPanel";
import StoryboardPanel from "@/components/StoryboardPanel";
export const dynamic = "force-dynamic";
export default async function Project({ params }: { params: { id: string } }) {
  const sb = supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const { data: p } = await sb.from("projects").select("*").eq("id", params.id).maybeSingle();
  if (!p || !user) notFound();
  const { data: scripts } = await sb.from("scripts").select("*").eq("project_id", p.id).order("version", { ascending: false }).limit(1);
  const script = scripts?.[0] ?? null;
  const approved = script?.approval_status === "approved";
  const { data: scenes } = script
    ? await sb.from("scenes").select("*").eq("script_id", script.id).order("scene_number")
    : { data: [] as any[] };

  let assets: any[] = [];
  if (approved) {
    const { data: rows } = await sb.from("media_assets").select("*").eq("project_id", p.id).eq("asset_type", "image").order("created_at");
    const paths = (rows ?? []).map((r: any) => r.storage_path).filter(Boolean);
    const urls = new Map<string, string>();
    if (paths.length) {
      const { data: signed } = await sb.storage.from("project-files").createSignedUrls(paths, 3600);
      (signed ?? []).forEach((s: any) => { if (s.signedUrl && s.path) urls.set(s.path, s.signedUrl); });
    }
    assets = (rows ?? []).map((r: any) => ({ ...r, url: urls.get(r.storage_path) ?? null }));
  }

  const rows: [string, string][] = [["Tema", p.topic], ["Tipo", p.content_type], ["Estilo", p.visual_style], ["Tom", p.tone],
    ["Formato", p.aspect_ratio], ["Duração", `${p.target_duration} s`], ["Resolução", p.resolution], ["Status", STATUS[p.status] ?? p.status]];
  return (
    <div className="max-w-4xl space-y-6">
      <Link href="/" className="text-xs text-zinc-400 hover:text-zinc-200">← Voltar ao dashboard</Link>
      <h1 className="text-2xl font-semibold">{p.title || p.topic}</h1>
      <dl className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 bg-zinc-900/60">
        {rows.map(([k, v]) => (<div key={k} className="flex gap-4 p-3 text-sm"><dt className="w-28 text-zinc-400">{k}</dt><dd>{v}</dd></div>))}
      </dl>
      {approved ? (
        <>
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-medium">Storyboard e imagens</h2>
            <Link href={`/projects/${p.id}/audio`} className="btn">Ir para a narração →</Link>
          </div>
          <StoryboardPanel key={script.id} projectId={p.id} userId={user.id} initialScenes={scenes ?? []} initialAssets={assets} />
        </>
      ) : (
        <>
          <h2 className="text-lg font-medium">Roteiro</h2>
          <ScriptPanel key={script?.id ?? "none"} projectId={p.id} target={p.target_duration} script={script} initial={scenes ?? []} own={!!p.own_script} />
        </>
      )}
    </div>
  );
}
