"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";

type Scene = {
  id: string; scene_number: number; title: string | null; narration_text: string | null; visual_prompt: string | null;
  video_prompt: string | null; sfx_suggestion: string | null; transition: string | null; caption: string | null;
  duration: number; media_type: string;
};
type Script = { id: string; version: number; approval_status: string; structured_content: any } | null;

export default function ScriptPanel({ projectId, target, script, initial, own = false }: { projectId: string; target: number; script: Script; initial: Scene[]; own?: boolean }) {
  const router = useRouter();
  const sb = supabaseBrowser();
  const [scenes, setScenes] = useState<Scene[]>(initial);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [instr, setInstr] = useState<Record<string, string>>({});
  const approved = script?.approval_status === "approved";
  const rejected = script?.approval_status === "rejected";
  const total = scenes.reduce((a, s) => a + Number(s.duration || 0), 0);
  const edit = (id: string, patch: Partial<Scene>) => setScenes((p) => p.map((s) => (s.id === id ? { ...s, ...patch } : s)));

  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setMsg("");
    try { await fn(); } catch (e: any) { setMsg(e?.message ?? "Erro desconhecido"); }
    setBusy("");
  }
  async function post(body: object) {
    const r = await fetch("/api/script/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Erro ao falar com o servidor.");
    return j;
  }
  const must = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  const fields = (s: Scene) => ({ title: s.title, narration_text: s.narration_text, visual_prompt: s.visual_prompt, video_prompt: s.video_prompt, duration: s.duration, media_type: s.media_type });

  const generate = () => run("gen", async () => { await post({ projectId }); router.refresh(); });
  const save = (s: Scene) => run("save" + s.id, async () => {
    const { error } = await sb.from("scenes").update(fields(s)).eq("id", s.id); must(error); setMsg("Cena " + s.scene_number + " salva.");
  });
  const regen = (s: Scene) => run("regen" + s.id, async () => {
    const j = await post({ sceneId: s.id, instruction: instr[s.id] ?? "" }); edit(s.id, j.scene);
  });
  const approve = () => run("approve", async () => {
    for (const s of scenes) { const { error } = await sb.from("scenes").update({ ...fields(s), approval_status: "approved" }).eq("id", s.id); must(error); }
    const e1 = (await sb.from("scripts").update({ approval_status: "approved", full_text: scenes.map((s) => s.narration_text).join("\n\n") }).eq("id", script!.id)).error; must(e1);
    const e2 = (await sb.from("projects").update({ status: "storyboard_created" }).eq("id", projectId)).error; must(e2);
    router.refresh();
  });
  const reject = () => run("reject", async () => {
    const e1 = (await sb.from("scripts").update({ approval_status: "rejected" }).eq("id", script!.id)).error; must(e1);
    const e2 = (await sb.from("projects").update({ status: "created" }).eq("id", projectId)).error; must(e2);
    router.refresh();
  });

  if (!script || rejected) {
    return (
      <div className="space-y-3">
        {rejected && <p className="text-sm text-amber-400">Roteiro reprovado. Você pode gerar uma nova versão.</p>}
        <button className="btn" disabled={!!busy} onClick={generate}>{busy === "gen" ? (own ? "Analisando o roteiro..." : "Gerando roteiro...") : own ? "Analisar e dividir meu roteiro" : "Gerar roteiro"}</button>
        {msg && <p className="text-sm text-red-400">{msg}</p>}
      </div>
    );
  }
  const sc = script.structured_content ?? {};
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
        <div className="font-medium">Roteiro v{script.version} — {approved ? "Aprovado" : "Aguardando aprovação"}</div>
        {sc.description && <p className="mt-1 text-zinc-300">{sc.description}</p>}
        {sc.cta && <p className="mt-1 text-zinc-400">CTA: {sc.cta}</p>}
        {sc.notes && <p className="mt-2 whitespace-pre-line text-xs text-zinc-400">{sc.notes}</p>}
        <p className="mt-2 text-xs text-amber-400">Atenção: o roteiro vem da IA, sem pesquisa na web. Verifique fatos, datas e números antes de aprovar.</p>
        <p className="mt-1 text-xs text-zinc-400">Duração somada: {total}s (alvo: {target}s)</p>
      </div>
      {scenes.map((s) => (
        <div key={s.id} className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <div className="flex gap-2">
            <span className="w-8 shrink-0 pt-2 text-sm text-violet-400">#{s.scene_number}</span>
            <input className="input" disabled={approved} value={s.title ?? ""} onChange={(e) => edit(s.id, { title: e.target.value })} />
            <input className="input w-24" type="number" min={2} disabled={approved} value={s.duration} onChange={(e) => edit(s.id, { duration: Number(e.target.value) })} title="Duração (s)" />
            <select className="input w-44" disabled={approved} value={s.media_type} onChange={(e) => edit(s.id, { media_type: e.target.value })}>
              <option value="image">Imagem estática</option><option value="animated_image">Imagem animada</option><option value="video">Vídeo</option>
            </select>
          </div>
          <label className="block text-xs text-zinc-400">Narração<textarea className="input mt-1" rows={3} disabled={approved} value={s.narration_text ?? ""} onChange={(e) => edit(s.id, { narration_text: e.target.value })} /></label>
          <label className="block text-xs text-zinc-400">Prompt de imagem<textarea className="input mt-1" rows={2} disabled={approved} value={s.visual_prompt ?? ""} onChange={(e) => edit(s.id, { visual_prompt: e.target.value })} /></label>
          <label className="block text-xs text-zinc-400">Prompt de vídeo<textarea className="input mt-1" rows={2} disabled={approved} value={s.video_prompt ?? ""} onChange={(e) => edit(s.id, { video_prompt: e.target.value })} /></label>
          <p className="text-xs text-zinc-500">Efeito sonoro: {s.sfx_suggestion || "—"} · Transição: {s.transition || "—"} · Legenda: {s.caption || "—"}</p>
          {!approved && (
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn2" disabled={!!busy} onClick={() => save(s)}>{busy === "save" + s.id ? "Salvando..." : "Salvar edições"}</button>
              <input className="input max-w-xs" placeholder="Instrução opcional (ex.: mais dramático)" value={instr[s.id] ?? ""} onChange={(e) => setInstr({ ...instr, [s.id]: e.target.value })} />
              <button className="btn2" disabled={!!busy} onClick={() => regen(s)}>{busy === "regen" + s.id ? "Regenerando..." : "Regenerar só esta cena"}</button>
            </div>
          )}
        </div>
      ))}
      {msg && <p className="text-sm text-amber-400">{msg}</p>}
      {approved ? (
        <p className="text-sm text-emerald-400">Roteiro aprovado. O storyboard foi criado com estas cenas. Próxima fase: geração de imagens.</p>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button className="btn" disabled={!!busy} onClick={approve}>{busy === "approve" ? "Aprovando..." : "Aprovar roteiro"}</button>
          <button className="btn2" disabled={!!busy} onClick={reject}>Reprovar</button>
          <button className="btn2" disabled={!!busy} onClick={() => confirm("Gerar uma nova versão? A versão atual fica guardada no histórico.") && generate()}>{busy === "gen" ? "Gerando..." : "Gerar nova versão"}</button>
        </div>
      )}
    </div>
  );
}
