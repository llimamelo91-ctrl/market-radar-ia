"use client";
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

type Scene = {
  id: string; project_id: string; script_id: string | null; scene_number: number; title: string | null;
  narration_text: string | null; visual_prompt: string | null; video_prompt: string | null;
  sfx_suggestion: string | null; transition: string | null; caption: string | null; visual_description: string | null;
  duration: number; media_type: string;
};
type Asset = { id: string; scene_id: string; status: string; storage_path: string; provider: string | null; url: string | null };

export default function StoryboardPanel({ projectId, userId, initialScenes, initialAssets }: { projectId: string; userId: string; initialScenes: Scene[]; initialAssets: Asset[] }) {
  const sb = supabaseBrowser();
  const [scenes, setScenes] = useState<Scene[]>(initialScenes);
  const [assets, setAssets] = useState<Asset[]>(initialAssets);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const must = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setMsg("");
    try { await fn(); } catch (e: any) { setMsg(e?.message ?? "Erro desconhecido"); }
    setBusy("");
  }
  const edit = (id: string, patch: Partial<Scene>) => setScenes((p) => p.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  const sceneAssets = (id: string) => assets.filter((a) => a.scene_id === id);
  const shown = (id: string) => { const l = sceneAssets(id); return l.find((a) => a.status === "approved") ?? l[l.length - 1]; };
  const approvedCount = scenes.filter((s) => sceneAssets(s.id).some((a) => a.status === "approved")).length;

  const saveScene = (s: Scene) => run("save" + s.id, async () => {
    const { error } = await sb.from("scenes").update({
      title: s.title, narration_text: s.narration_text, visual_prompt: s.visual_prompt, video_prompt: s.video_prompt,
      duration: s.duration, media_type: s.media_type,
    }).eq("id", s.id);
    must(error); setMsg("Cena " + s.scene_number + " salva.");
  });

  const genImage = (s: Scene) => run("gen" + s.id, async () => {
    await sb.from("scenes").update({ visual_prompt: s.visual_prompt }).eq("id", s.id); // garante que o prompt editado seja usado
    const r = await fetch("/api/images/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sceneId: s.id }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Erro ao gerar a imagem.");
    setAssets((p) => [...p, j.asset]);
  });

  const approve = (a: Asset) => run("ap" + a.id, async () => {
    const others = assets.filter((x) => x.scene_id === a.scene_id && x.status === "approved" && x.id !== a.id).map((x) => x.id);
    if (others.length) must((await sb.from("media_assets").update({ status: "ready" }).in("id", others)).error);
    must((await sb.from("media_assets").update({ status: "approved" }).eq("id", a.id)).error);
    setAssets((p) => p.map((x) => (x.scene_id !== a.scene_id ? x : { ...x, status: x.id === a.id ? "approved" : x.status === "approved" ? "ready" : x.status })));
  });

  const cancelRef = useRef(false);
  const [progress, setProgress] = useState("");
  // Gera as imagens de várias cenas em sequência (uma chamada por imagem, com parada se a cota acabar)
  const genAllImages = () => run("batch", async () => {
    let todo = scenes.filter((s) => s.visual_prompt?.trim() && sceneAssets(s.id).length === 0);
    if (!todo.length) {
      if (!confirm("Todas as cenas já têm imagem. Gerar uma nova imagem para TODAS? Isso gasta a cota gratuita do dia.")) return;
      todo = scenes.filter((s) => s.visual_prompt?.trim());
    }
    if (!todo.length) { setMsg("Nenhuma cena tem prompt de imagem."); return; }
    if (!confirm(`Gerar ${todo.length} imagem(ns)? Cada uma gasta cerca de 173 dos 10.000 neurons gratuitos do dia (total estimado: ${Math.round(todo.length * 172.8)}).`)) return;
    cancelRef.current = false; let done = 0; const failed: string[] = [];
    try {
      for (const s of todo) {
        if (cancelRef.current) { setMsg(`Cancelado. ${done} de ${todo.length} imagens geradas.`); break; }
        setProgress(`Gerando imagem ${done + 1} de ${todo.length} (cena ${s.scene_number})...`);
        must((await sb.from("scenes").update({ visual_prompt: s.visual_prompt }).eq("id", s.id)).error);
        const r = await fetch("/api/images/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sceneId: s.id }) });
        const j: any = await r.json().catch(() => ({}));
        if (!r.ok) {
          if (r.status === 429 || r.status === 503) throw new Error(`Parou na cena ${s.scene_number} (${done} de ${todo.length} geradas): ` + (j.error || "erro ao gerar a imagem."));
          failed.push(`cena ${s.scene_number}: ${j.error || "erro ao gerar a imagem."}`); continue;
        }
        setAssets((p) => [...p, j.asset]); done++;
      }
      if (!cancelRef.current) setMsg(`${done} imagem(ns) geradas. Confira e aprove.` + (failed.length ? `\nNão geradas (corrija o prompt e use o botão da cena):\n` + failed.join("\n") : ""));
    } finally { setProgress(""); }
  });
  // Aprova de uma vez a imagem atual de cada cena que ainda não tem imagem aprovada
  const approveAll = () => run("apall", async () => {
    const targets = scenes.map((s) => shown(s.id)).filter((a): a is Asset => !!a && a.status !== "approved");
    if (!targets.length) { setMsg("Não há imagens pendentes de aprovação."); return; }
    if (!confirm(`Aprovar a imagem atual de ${targets.length} cena(s)?`)) return;
    const ids = targets.map((a) => a.id);
    must((await sb.from("media_assets").update({ status: "approved" }).in("id", ids)).error);
    setAssets((p) => p.map((x) => (ids.includes(x.id) ? { ...x, status: "approved" } : x)));
    setMsg(`${targets.length} imagem(ns) aprovada(s).`);
  });

  const upload = (s: Scene, file: File | undefined) => run("up" + s.id, async () => {
    if (!file) return;
    const ext = ({ "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as Record<string, string>)[file.type];
    if (!ext) throw new Error("Use uma imagem PNG, JPG ou WEBP.");
    if (file.size > 8 * 1024 * 1024) throw new Error("A imagem passa de 8 MB. Reduza o tamanho e tente de novo.");
    const path = `users/${userId}/projects/${projectId}/images/${s.id}-${Date.now()}.${ext}`;
    must((await sb.storage.from("project-files").upload(path, file, { contentType: file.type })).error);
    const { data, error } = await sb.from("media_assets").insert({ project_id: projectId, scene_id: s.id, asset_type: "image", provider: "upload", storage_path: path, status: "ready", metadata: { filename: file.name } }).select("*").single();
    must(error);
    const { data: signed } = await sb.storage.from("project-files").createSignedUrl(path, 3600);
    setAssets((p) => [...p, { ...(data as any), url: signed?.signedUrl ?? null }]);
  });

  async function renumber(list: Scene[]) {
    const next = list.map((s, i) => ({ ...s, scene_number: i + 1 }));
    for (const s of next) {
      const old = scenes.find((o) => o.id === s.id);
      if (!old || old.scene_number !== s.scene_number) must((await sb.from("scenes").update({ scene_number: s.scene_number }).eq("id", s.id)).error);
    }
    setScenes(next);
  }
  const move = (i: number, d: number) => run("mv" + i, async () => {
    const l = [...scenes]; const j = i + d; if (j < 0 || j >= l.length) return;
    [l[i], l[j]] = [l[j], l[i]]; await renumber(l);
  });
  const remove = (s: Scene) => run("rm" + s.id, async () => {
    if (!confirm("Excluir a cena " + s.scene_number + " e as imagens dela?")) return;
    const paths = sceneAssets(s.id).map((a) => a.storage_path);
    if (paths.length) await sb.storage.from("project-files").remove(paths);
    must((await sb.from("scenes").delete().eq("id", s.id)).error);
    setAssets((p) => p.filter((a) => a.scene_id !== s.id));
    await renumber(scenes.filter((x) => x.id !== s.id));
  });
  const insertScene = async (base: Partial<Scene>) => {
    const { id: _i, ...rest } = base as any;
    const { data, error } = await sb.from("scenes").insert({ ...rest, project_id: projectId, approval_status: "approved" }).select("*").single();
    must(error); return data as Scene;
  };
  const duplicate = (i: number) => run("dup" + i, async () => {
    const src = scenes[i];
    const { scene_number: _n, ...copy } = src as any;
    const created = await insertScene({ ...copy, title: (src.title ?? "") + " (cópia)", scene_number: src.scene_number + 1 });
    const l = [...scenes]; l.splice(i + 1, 0, created); await renumber(l);
  });
  const add = () => run("add", async () => {
    const last = scenes[scenes.length - 1];
    const created = await insertScene({ script_id: last?.script_id ?? null, scene_number: scenes.length + 1, title: "Nova cena", narration_text: "", visual_prompt: "", video_prompt: "", duration: 5, media_type: "image" });
    setScenes([...scenes, created]);
  });

  return (
    <div className="space-y-4">
      <p className="text-sm text-zinc-400">Imagens aprovadas: {approvedCount} de {scenes.length} cenas. As imagens são geradas no Cloudflare e podem sair em formato quadrado; o enquadramento final (9:16, 16:9) será ajustado na edição.</p>
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={!!busy} onClick={genAllImages}>{busy === "batch" ? "Gerando..." : "Gerar imagens das cenas sem imagem"}</button>
        <button className="btn2" disabled={!!busy} onClick={approveAll}>Aprovar todas as imagens</button>
        {busy === "batch" && <button className="btn2" onClick={() => { cancelRef.current = true; }}>Cancelar</button>}
        {progress && <span className="text-xs text-violet-300">{progress}</span>}
      </div>
      {scenes.map((s, i) => {
        const cur = shown(s.id); const list = sceneAssets(s.id);
        return (
          <div key={s.id} className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="flex flex-wrap gap-2">
              <span className="pt-2 text-sm text-violet-400">#{s.scene_number}</span>
              <input className="input min-w-[10rem] flex-1" value={s.title ?? ""} onChange={(e) => edit(s.id, { title: e.target.value })} />
              <input className="input w-20" type="number" min={2} value={s.duration} onChange={(e) => edit(s.id, { duration: Number(e.target.value) })} title="Duração (s)" />
              <select className="input w-44" value={s.media_type} onChange={(e) => edit(s.id, { media_type: e.target.value })}>
                <option value="image">Imagem estática</option><option value="animated_image">Imagem animada</option><option value="video">Vídeo</option>
              </select>
              <button className="btn2" disabled={!!busy || i === 0} onClick={() => move(i, -1)} title="Subir">↑</button>
              <button className="btn2" disabled={!!busy || i === scenes.length - 1} onClick={() => move(i, 1)} title="Descer">↓</button>
              <button className="btn2" disabled={!!busy} onClick={() => duplicate(i)}>Duplicar</button>
              <button className="btn2 text-red-400" disabled={!!busy} onClick={() => remove(s)}>Excluir</button>
            </div>
            <div className="grid gap-3 md:grid-cols-[1fr_16rem]">
              <div className="space-y-2">
                <label className="block text-xs text-zinc-400">Narração<textarea className="input mt-1" rows={2} value={s.narration_text ?? ""} onChange={(e) => edit(s.id, { narration_text: e.target.value })} /></label>
                <label className="block text-xs text-zinc-400">Prompt de imagem<textarea className="input mt-1" rows={2} value={s.visual_prompt ?? ""} onChange={(e) => edit(s.id, { visual_prompt: e.target.value })} /></label>
                <label className="block text-xs text-zinc-400">Prompt de vídeo (para usar no Flow)<textarea className="input mt-1" rows={2} value={s.video_prompt ?? ""} onChange={(e) => edit(s.id, { video_prompt: e.target.value })} /></label>
              </div>
              <div className="space-y-2">
                {cur?.url ? (
                  <a href={cur.url} target="_blank" rel="noreferrer" title="Abrir ampliada">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={cur.url} alt={"Cena " + s.scene_number} className="w-full rounded-lg border border-zinc-700 object-cover" style={{ aspectRatio: "9 / 16", maxHeight: "18rem" }} />
                  </a>
                ) : <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-zinc-700 text-xs text-zinc-500">Sem imagem</div>}
                {cur && <p className="text-xs text-zinc-400">{cur.status === "approved" ? "Aprovada" : "Aguardando aprovação"} · {cur.provider === "upload" ? "upload próprio" : "IA"}</p>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn2" disabled={!!busy} onClick={() => saveScene(s)}>{busy === "save" + s.id ? "Salvando..." : "Salvar edições"}</button>
              <button className="btn" disabled={!!busy} onClick={() => genImage(s)}>{busy === "gen" + s.id ? "Gerando imagem..." : list.length ? "Gerar nova imagem" : "Gerar imagem"}</button>
              {cur && cur.status !== "approved" && <button className="btn2" disabled={!!busy} onClick={() => approve(cur)}>Aprovar imagem</button>}
              <label className="btn2 cursor-pointer">{busy === "up" + s.id ? "Enviando..." : "Enviar imagem própria"}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={!!busy} onChange={(e) => { upload(s, e.target.files?.[0]); e.target.value = ""; }} />
              </label>
            </div>
            {list.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {list.map((a) => a.url && (
                  <button key={a.id} className={"overflow-hidden rounded border " + (a.status === "approved" ? "border-emerald-500" : "border-zinc-700")} title={a.status === "approved" ? "Aprovada" : "Clique para aprovar esta"} disabled={!!busy || a.status === "approved"} onClick={() => approve(a)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={a.url} alt="Versão" className="h-14 w-10 object-cover" />
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <button className="btn2" disabled={!!busy} onClick={add}>+ Adicionar cena</button>
      {msg && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-amber-500 bg-zinc-900 p-3 text-sm text-amber-300 shadow-lg">
          <div className="flex items-start gap-3">
            <span className="flex-1 whitespace-pre-line">{msg}</span>
            <button className="text-zinc-400 hover:text-zinc-200" onClick={() => setMsg("")} aria-label="Fechar">✕</button>
          </div>
        </div>
      )}
      {(busy.startsWith("gen") || busy === "batch") && (
        <div className="fixed bottom-4 left-4 z-50 rounded-lg border border-violet-500 bg-zinc-900 p-3 text-sm text-violet-300 shadow-lg">Gerando imagem... pode levar até 30 segundos.</div>
      )}
    </div>
  );
}
