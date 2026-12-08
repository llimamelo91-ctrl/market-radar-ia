"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { splitSamples, wavBlob } from "@/lib/audioSplitClient";
import { trimSilence, remapTime } from "@/lib/audioTrim";

type Cue = { start: number; end: number; text: string };
type Scene = { id: string; scene_number: number; title: string | null; narration_text: string | null; duration: number; caption_cues: Cue[] | null };
type Track = { id: string; scene_id: string; status: string; storage_path: string; provider: string | null; voice: string | null; duration: number | null; url: string | null };
const VOICES = [{ id: "Sadaltager", label: "Masculina (Sadaltager)" }, { id: "Aoede", label: "Feminina (Aoede)" }];

export default function AudioPanel({ projectId, userId, initialScenes, initialTracks }: { projectId: string; userId: string; initialScenes: Scene[]; initialTracks: Track[] }) {
  const sb = supabaseBrowser();
  const [scenes, setScenes] = useState<Scene[]>(initialScenes);
  const [tracks, setTracks] = useState<Track[]>(initialTracks);
  const [voice, setVoice] = useState("Sadaltager");
  const [maxPause, setMaxPause] = useState(0.35);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const must = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setMsg("");
    try { await fn(); } catch (e: any) { setMsg(e?.message ?? "Erro desconhecido"); }
    setBusy("");
  }
  const ofScene = (id: string) => tracks.filter((t) => t.scene_id === id);
  const current = (id: string) => { const l = ofScene(id); return l.find((t) => t.status === "approved") ?? l[l.length - 1]; };
  const approvedCount = scenes.filter((s) => ofScene(s.id).some((t) => t.status === "approved")).length;

  async function generate(s: Scene) {
    const r = await fetch("/api/audio/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sceneId: s.id, voice }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Erro ao gerar a narração.");
    setTracks((p) => [...p, j.track]);
  }
  const gen = (s: Scene) => run("gen" + s.id, () => generate(s));
  // Divide um áudio contínuo em uma narração por cena (no navegador) e salva
  async function splitSave(ab: ArrayBuffer, todo: Scene[], provider: string, v: string | null): Promise<number> {
    const ctx = new AudioContext();
    let buf: AudioBuffer;
    try { buf = await ctx.decodeAudioData(ab); } catch { ctx.close(); throw new Error("Não foi possível ler este áudio. Tente exportar em WAV ou MP3."); }
    ctx.close();
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels; }
    const parts = splitSamples(mono, buf.sampleRate, todo.map((s) => (s.narration_text as string).trim().length + 8));
    const stamp = Date.now(); const rows: any[] = [];
    for (let i = 0; i < todo.length; i++) {
      const path = `users/${userId}/projects/${projectId}/audio/${todo[i].id}-${stamp}.wav`;
      must((await sb.storage.from("project-files").upload(path, wavBlob(parts[i], buf.sampleRate), { contentType: "audio/wav" })).error);
      rows.push({ project_id: projectId, scene_id: todo[i].id, provider, voice: v, storage_path: path, duration: Math.round((parts[i].length / buf.sampleRate) * 100) / 100, status: "ready" });
    }
    const { data, error } = await sb.from("audio_tracks").insert(rows).select("*");
    must(error);
    const { data: signed } = await sb.storage.from("project-files").createSignedUrls(rows.map((r) => r.storage_path), 3600);
    const urls = new Map<string, string>(); (signed ?? []).forEach((x: any) => { if (x.signedUrl && x.path) urls.set(x.path, x.signedUrl); });
    setTracks((p) => [...p, ...((data ?? []) as any[]).map((t) => ({ ...t, url: urls.get(t.storage_path) ?? null }))]);
    await sb.from("projects").update({ status: "audio_generated" }).eq("id", projectId).in("status", ["storyboard_created", "visuals_generating", "visuals_awaiting_approval"]);
    return todo.length;
  }

  // Uma única chamada ao Gemini para várias cenas (a cota gratuita é de poucas chamadas por dia)
  const genFull = () => run("all", async () => {
    let todo = scenes.filter((s) => s.narration_text?.trim() && ofScene(s.id).length === 0);
    if (!todo.length) {
      if (!confirm("Todas as cenas já têm narração. Gerar uma nova versão para todas, com 1 chamada?")) return;
      todo = scenes.filter((s) => s.narration_text?.trim());
    }
    if (!todo.length) { setMsg("Nenhuma cena com texto de narração."); return; }
    const r = await fetch("/api/audio/generate-full", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sceneIds: todo.map((s) => s.id), voice }) });
    const j: any = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || "Erro ao gerar a narração.");
    const ordered = (j.sceneIds as string[]).map((id) => scenes.find((s) => s.id === id)).filter((s): s is Scene => !!s);
    const file = await fetch(j.fullUrl);
    if (!file.ok) throw new Error("Não foi possível baixar o áudio gerado. Tente novamente.");
    const n = await splitSave(await file.arrayBuffer(), ordered, "gemini-tts", voice);
    await sb.storage.from("project-files").remove([j.fullPath]); // apaga o arquivo provisório
    setMsg(`Narração criada para ${n} cena(s) com uma única chamada. Ouça cada cena e confira os cortes.`);
  });
  const copyText = async () => {
    const text = scenes.filter((s) => s.narration_text?.trim()).map((s) => (s.narration_text as string).trim()).join("\n\n");
    try { await navigator.clipboard.writeText(text); setMsg("Texto completo da narração copiado. Cole no Google AI Studio."); } catch { setMsg("Não foi possível copiar. Selecione o texto das cenas manualmente."); }
  };
  // Narração feita fora (ex.: site do Google AI Studio): um arquivo só, dividido por cena no navegador
  const uploadFull = (file: File | undefined) => run("full", async () => {
    if (!file) return;
    if (!/^audio\//.test(file.type)) throw new Error("Use um arquivo de áudio (MP3, WAV ou M4A).");
    if (file.size > 30 * 1024 * 1024) throw new Error("O áudio passa de 30 MB.");
    const todo = scenes.filter((s) => s.narration_text?.trim());
    if (!todo.length) throw new Error("Nenhuma cena com texto de narração.");
    if (!confirm(`Dividir este áudio em ${todo.length} cenas, na ordem do storyboard? O áudio deve narrar exatamente os textos das cenas, na mesma ordem.`)) return;
    const n = await splitSave(await file.arrayBuffer(), todo, "upload", null);
    setMsg(`Áudio dividido em ${n} cenas. Ouça cada cena e confira os cortes.`);
  });
  // Remove pausas longas da narração atual da cena (qualquer origem: Gemini, áudio próprio, narração dividida)
  async function trimOne(s: Scene): Promise<string> {
    const t = current(s.id);
    if (!t?.url) return `Cena ${s.scene_number}: sem narração.`;
    const ctx = new AudioContext();
    let buf: AudioBuffer;
    try { buf = await ctx.decodeAudioData(await (await fetch(t.url)).arrayBuffer()); } finally { ctx.close(); }
    const mono = new Float32Array(buf.length);
    for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) mono[i] += d[i] / buf.numberOfChannels; }
    const { out, segs } = trimSilence(mono, buf.sampleRate, maxPause);
    const before = buf.duration, after = out.length / buf.sampleRate;
    if (before - after < 0.15) return `Cena ${s.scene_number}: nenhuma pausa longa encontrada.`;
    const path = `users/${userId}/projects/${projectId}/audio/${s.id}-trim-${Date.now()}.wav`;
    must((await sb.storage.from("project-files").upload(path, wavBlob(out, buf.sampleRate), { contentType: "audio/wav" })).error);
    const wasApproved = t.status === "approved";
    const { data, error } = await sb.from("audio_tracks").insert({ project_id: projectId, scene_id: s.id, provider: t.provider, voice: t.voice, storage_path: path, duration: Math.round(after * 100) / 100, status: wasApproved ? "approved" : "ready" }).select("*").single();
    must(error);
    if (wasApproved) must((await sb.from("audio_tracks").update({ status: "ready" }).eq("id", t.id)).error);
    const { data: signed } = await sb.storage.from("project-files").createSignedUrl(path, 3600);
    const nt = { ...(data as any), url: signed?.signedUrl ?? null } as Track;
    setTracks((p) => [...p.map((x) => (x.id === t.id && wasApproved ? { ...x, status: "ready" } : x)), nt]);
    if (s.caption_cues?.length) { // legendas acompanham o novo tempo
      const cues = s.caption_cues.map((c) => { const a = remapTime(segs, c.start); const b = Math.max(remapTime(segs, c.end), a + 0.2); return { ...c, start: Math.round(a * 100) / 100, end: Math.round(b * 100) / 100 }; });
      must((await sb.from("scenes").update({ caption_cues: cues }).eq("id", s.id)).error);
      setScenes((p) => p.map((x) => (x.id === s.id ? { ...x, caption_cues: cues } : x)));
    }
    return `Cena ${s.scene_number}: ${before.toFixed(1)} s → ${after.toFixed(1)} s (${(before - after).toFixed(1)} s de pausas removidas).`;
  }
  const trim = (s: Scene) => run("trim" + s.id, async () => { setMsg(await trimOne(s)); });
  const trimAll = () => run("trimall", async () => {
    const todo = scenes.filter((s) => current(s.id)?.url);
    if (!todo.length) { setMsg("Nenhuma cena com narração."); return; }
    if (!confirm(`Remover pausas longas de ${todo.length} cena(s)? As versões originais ficam guardadas em "Versões anteriores".`)) return;
    const lines: string[] = [];
    for (const s of todo) { setBusy("trimall:" + s.scene_number); lines.push(await trimOne(s)); }
    setMsg(lines.join("\n"));
  });
  const approve = (t: Track) => run("ap" + t.id, async () => {
    const others = tracks.filter((x) => x.scene_id === t.scene_id && x.status === "approved" && x.id !== t.id).map((x) => x.id);
    if (others.length) must((await sb.from("audio_tracks").update({ status: "ready" }).in("id", others)).error);
    must((await sb.from("audio_tracks").update({ status: "approved" }).eq("id", t.id)).error);
    setTracks((p) => p.map((x) => (x.scene_id !== t.scene_id ? x : { ...x, status: x.id === t.id ? "approved" : x.status === "approved" ? "ready" : x.status })));
  });
  const upload = (s: Scene, file: File | undefined) => run("up" + s.id, async () => {
    if (!file) return;
    const ext = ({ "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/m4a": "m4a" } as Record<string, string>)[file.type];
    if (!ext) throw new Error("Use um áudio MP3, WAV ou M4A.");
    if (file.size > 15 * 1024 * 1024) throw new Error("O áudio passa de 15 MB.");
    const duration = await new Promise<number | null>((res) => {
      const a = new Audio(URL.createObjectURL(file));
      a.onloadedmetadata = () => res(isFinite(a.duration) ? Math.round(a.duration * 100) / 100 : null);
      a.onerror = () => res(null);
    });
    const path = `users/${userId}/projects/${projectId}/audio/${s.id}-${Date.now()}.${ext}`;
    must((await sb.storage.from("project-files").upload(path, file, { contentType: file.type })).error);
    const { data, error } = await sb.from("audio_tracks").insert({ project_id: projectId, scene_id: s.id, provider: "upload", voice: null, storage_path: path, duration, status: "ready" }).select("*").single();
    must(error);
    const { data: signed } = await sb.storage.from("project-files").createSignedUrl(path, 3600);
    setTracks((p) => [...p, { ...(data as any), url: signed?.signedUrl ?? null }]);
  });
  const fit = (s: Scene, t: Track) => run("fit" + s.id, async () => {
    const d = Math.ceil(Number(t.duration));
    must((await sb.from("scenes").update({ duration: d }).eq("id", s.id)).error);
    setScenes((p) => p.map((x) => (x.id === s.id ? { ...x, duration: d } : x)));
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
        <label className="text-sm">Voz
          <select className="input ml-2 inline-block w-56" value={voice} onChange={(e) => setVoice(e.target.value)}>{VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</select>
        </label>
        <button className="btn" disabled={!!busy} onClick={genFull}>{busy === "all" ? "Gerando narração completa..." : "Gerar narração do vídeo inteiro (1 chamada)"}</button>
        <button className="btn2" disabled={!!busy} onClick={copyText}>Copiar texto da narração</button>
        <label className="btn2 cursor-pointer">{busy === "full" ? "Dividindo áudio..." : "Enviar narração completa (1 arquivo)"}
          <input type="file" accept="audio/*" className="hidden" disabled={!!busy} onChange={(e) => { uploadFull(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <label className="text-xs text-zinc-400">Pausa máxima: {maxPause.toFixed(2)} s<input type="range" min={0.15} max={1} step={0.05} value={maxPause} onChange={(e) => setMaxPause(Number(e.target.value))} className="ml-2 align-middle" /></label>
        <button className="btn2" disabled={!!busy} onClick={trimAll}>{busy.startsWith("trimall") ? `Cortando pausas (cena ${busy.split(":")[1] ?? ""})...` : "Remover pausas longas (todas as cenas)"}</button>
        <span className="text-xs text-zinc-400">Narrações aprovadas: {approvedCount} de {scenes.length}</span>
        <p className="w-full text-xs text-zinc-500">A cota gratuita do Gemini para voz é pequena (relatos indicam cerca de 10 chamadas por dia). Por isso o botão acima gera todas as cenas numa chamada só e divide o áudio automaticamente. Gerar cena por cena gasta uma chamada cada.</p>
      </div>
      {scenes.map((s) => {
        const cur = current(s.id); const list = ofScene(s.id).filter((t) => t.id !== cur?.id);
        return (
          <div key={s.id} className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="text-sm"><span className="text-violet-400">#{s.scene_number}</span> {s.title} <span className="text-xs text-zinc-500">· cena de {s.duration}s</span></div>
            <p className="text-sm text-zinc-300">{s.narration_text || <em className="text-zinc-500">Sem texto de narração.</em>}</p>
            {cur?.url && (
              <div className="space-y-1">
                <audio controls src={cur.url} className="w-full" />
                <p className="text-xs text-zinc-400">{cur.status === "approved" ? "Aprovada" : "Aguardando aprovação"} · {cur.provider === "upload" ? "áudio próprio" : "voz " + cur.voice}{cur.duration ? ` · ${cur.duration}s` : ""}</p>
                {cur.duration && cur.duration > s.duration && (
                  <p className="text-xs text-amber-400">O áudio é mais longo que a cena ({s.duration}s). <button className="underline" disabled={!!busy} onClick={() => fit(s, cur)}>Ajustar a cena para {Math.ceil(cur.duration)}s</button></p>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button className="btn2" disabled={!!busy || !s.narration_text?.trim()} onClick={() => gen(s)}>{busy === "gen" + s.id ? "Gerando..." : cur ? "Gerar nova narração" : "Gerar narração"}</button>
              {cur && cur.status !== "approved" && <button className="btn2" disabled={!!busy} onClick={() => approve(cur)}>Aprovar narração</button>}
              <label className="btn2 cursor-pointer">{busy === "up" + s.id ? "Enviando..." : "Enviar áudio próprio"}
                <input type="file" accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,audio/m4a" className="hidden" disabled={!!busy} onChange={(e) => { upload(s, e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {cur?.url && <button className="btn2" disabled={!!busy} onClick={() => trim(s)}>{busy === "trim" + s.id ? "Cortando..." : "Remover pausas"}</button>}
            </div>
            {list.length > 0 && (
              <details className="text-xs text-zinc-400">
                <summary className="cursor-pointer">Versões anteriores ({list.length})</summary>
                <div className="mt-2 space-y-2">
                  {list.map((t) => t.url && (
                    <div key={t.id} className="flex flex-wrap items-center gap-2">
                      <audio controls src={t.url} className="h-8" />
                      <span>{t.provider === "upload" ? "áudio próprio" : "voz " + t.voice}</span>
                      <button className="btn2" disabled={!!busy} onClick={() => approve(t)}>Aprovar esta</button>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        );
      })}
      {msg && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-amber-500 bg-zinc-900 p-3 text-sm text-amber-300 shadow-lg">
          <div className="flex items-start gap-3"><span className="flex-1 whitespace-pre-line">{msg}</span><button className="text-zinc-400 hover:text-zinc-200" onClick={() => setMsg("")} aria-label="Fechar">✕</button></div>
        </div>
      )}
      {busy.startsWith("trim") && <div className="fixed bottom-4 left-4 z-50 rounded-lg border border-violet-500 bg-zinc-900 p-3 text-sm text-violet-300 shadow-lg">Analisando o áudio e cortando pausas...</div>}
      {(busy.startsWith("gen") || busy === "all" || busy === "full") && <div className="fixed bottom-4 left-4 z-50 rounded-lg border border-violet-500 bg-zinc-900 p-3 text-sm text-violet-300 shadow-lg">Gerando narração... pode levar até 1 minuto.</div>}
    </div>
  );
}
