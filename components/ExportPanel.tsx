"use client";
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { CapStyle } from "@/components/CaptionsPanel";

type Cue = { start: number; end: number; text: string };
type Scene = { id: string; scene_number: number; duration: number; media_type: string; caption_cues: Cue[] | null; imageUrl: string | null; imageApproved: boolean; audioUrl: string | null; audioDuration: number | null; audioApproved: boolean };
type Music = { id: string; path: string; url: string | null; name: string } | null;
type Item = { id: string; created_at: string; url: string | null };
const DEFAULT_STYLE: CapStyle = { size: 7, position: "middle", color: "#ffffff", highlight: "#facc15", outline: true, background: false, uppercase: true, highlightWords: true, animation: "pop" };
const FPS = 30;
const LEAD = 0.05; // atraso da narração dentro da cena

function dims(aspect: string, res: string) {
  const b = res === "1080p" ? 1080 : 720; const even = (n: number) => Math.round(n / 2) * 2;
  if (aspect === "9:16") return { w: b, h: even((b * 16) / 9) };
  if (aspect === "16:9") return { w: even((b * 16) / 9), h: b };
  return { w: b, h: b };
}

function drawCaption(ctx: CanvasRenderingContext2D, W: number, H: number, cue: Cue, tt: number, st: CapStyle) {
  const fs = (W * st.size) / 100;
  ctx.font = `800 ${fs}px Arial, Helvetica, sans-serif`; ctx.textBaseline = "middle"; ctx.textAlign = "left";
  let words = cue.text.split(" ").filter(Boolean); if (!words.length) return;
  if (st.uppercase) words = words.map((w) => w.toUpperCase());
  const space = ctx.measureText(" ").width; const maxW = W * 0.88;
  const lines: string[][] = []; let line: string[] = []; let lw = 0;
  for (const w of words) {
    const ww = ctx.measureText(w).width;
    if (line.length && lw + space + ww > maxW) { lines.push(line); line = [w]; lw = ww; } else { lw += (line.length ? space : 0) + ww; line.push(w); }
  }
  lines.push(line);
  const lh = fs * 1.2; const blockH = lines.length * lh;
  const y0 = st.position === "top" ? H * 0.08 + lh / 2 : st.position === "middle" ? (H - blockH) / 2 + lh / 2 : H * 0.9 - blockH + lh / 2;
  const hi = Math.min(words.length - 1, Math.floor(((tt - cue.start) / (cue.end - cue.start)) * words.length));
  const age = tt - cue.start; const cy = y0 + blockH / 2 - lh / 2;
  ctx.save();
  if (st.animation === "fade") ctx.globalAlpha = Math.min(1, age / 0.2);
  if (st.animation === "pop") { const s = 0.8 + 0.2 * Math.min(1, age / 0.15); ctx.translate(W / 2, cy); ctx.scale(s, s); ctx.translate(-W / 2, -cy); }
  let gi = 0;
  lines.forEach((ln, li) => {
    const widths = ln.map((w) => ctx.measureText(w).width);
    const lineW = widths.reduce((a, b) => a + b, 0) + space * (ln.length - 1);
    let x = (W - lineW) / 2; const y = y0 + li * lh;
    if (st.background) { ctx.fillStyle = "rgba(0,0,0,0.65)"; ctx.fillRect(x - fs * 0.3, y - lh / 2 + fs * 0.05, lineW + fs * 0.6, lh - fs * 0.1); }
    ln.forEach((w, k) => {
      if (st.outline) { ctx.lineWidth = fs * 0.14; ctx.strokeStyle = "#000"; ctx.lineJoin = "round"; ctx.strokeText(w, x, y); }
      ctx.fillStyle = st.highlightWords && gi === hi ? st.highlight : st.color;
      ctx.fillText(w, x, y); x += widths[k] + space; gi++;
    });
  });
  ctx.restore();
}

export default function ExportPanel({ projectId, userId, title, aspect, resolution, scenes, music: initMusic, style, history }: { projectId: string; userId: string; title: string; aspect: string; resolution: string; scenes: Scene[]; music: Music; style: CapStyle | null; history: Item[] }) {
  const sb = supabaseBrowser();
  const [music, setMusic] = useState<Music>(initMusic);
  const [volume, setVolume] = useState(15);
  const [transition, setTransition] = useState<"cut" | "fade">("fade");
  const [quality, setQuality] = useState<"normal" | "high">("normal");
  const [sceneLen, setSceneLen] = useState<"audio" | "max">("audio");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stage, setStage] = useState("");
  const [msg, setMsg] = useState("");
  const [result, setResult] = useState<{ url: string; size: number; saved: boolean } | null>(null);
  const [past, setPast] = useState<Item[]>(history);
  const cancel = useRef(false);
  const must = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  const st: CapStyle = { ...DEFAULT_STYLE, ...(style ?? {}) };
  const n = scenes.length;
  const check = [
    ["Imagens", scenes.filter((s) => s.imageUrl).length, scenes.filter((s) => s.imageApproved).length],
    ["Narrações", scenes.filter((s) => s.audioUrl).length, scenes.filter((s) => s.audioApproved).length],
    ["Legendas", scenes.filter((s) => (s.caption_cues ?? []).length).length, scenes.filter((s) => (s.caption_cues ?? []).length).length],
  ] as [string, number, number][];

  async function uploadMusic(file: File | undefined) {
    if (!file) return; setMsg("");
    try {
      const ext = ({ "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a", "audio/x-m4a": "m4a" } as Record<string, string>)[file.type];
      if (!ext) throw new Error("Use uma música em MP3, WAV ou M4A.");
      if (file.size > 20 * 1024 * 1024) throw new Error("A música passa de 20 MB.");
      const path = `users/${userId}/projects/${projectId}/audio/music-${Date.now()}.${ext}`;
      must((await sb.storage.from("project-files").upload(path, file, { contentType: file.type })).error);
      const { data, error } = await sb.from("media_assets").insert({ project_id: projectId, asset_type: "music", provider: "upload", storage_path: path, status: "ready", metadata: { filename: file.name } }).select("id").single();
      must(error);
      const { data: signed } = await sb.storage.from("project-files").createSignedUrl(path, 3600);
      setMusic({ id: (data as any).id, path, url: signed?.signedUrl ?? null, name: file.name });
    } catch (e: any) { setMsg(e?.message ?? "Erro ao enviar a música."); }
  }
  async function removeMusic() {
    if (!music) return;
    await sb.storage.from("project-files").remove([music.path]);
    await sb.from("media_assets").delete().eq("id", music.id);
    setMusic(null);
  }

  async function render() {
    setBusy(true); setMsg(""); setResult(null); setProgress(0); cancel.current = false;
    let jobId: string | null = null;
    const prevStatus = "edit_awaiting_approval";
    try {
      if (typeof VideoEncoder === "undefined") throw new Error("Este navegador não suporta a exportação (WebCodecs). Use o Chrome ou o Edge atualizado.");
      // @ts-ignore - biblioteca carregada só no navegador
      const mb: any = await import("mediabunny");
      const { w: W, h: H } = dims(aspect, resolution);
      if (mb.canEncodeVideo && !(await mb.canEncodeVideo("avc", { width: W, height: H }))) throw new Error(`Este navegador não consegue codificar vídeo H.264 em ${W}x${H}. Tente 720p.`);
      if (mb.canEncodeAudio && !(await mb.canEncodeAudio("aac"))) throw new Error("Este navegador não consegue codificar áudio AAC.");

      const job = await sb.from("render_jobs").insert({ project_id: projectId, provider: "browser", status: "processing" }).select("id").single();
      must(job.error); jobId = (job.data as any).id;
      await sb.from("projects").update({ status: "rendering" }).eq("id", projectId);

      // 1) narrações: a duração REAL vem do arquivo decodificado (não do valor salvo no banco)
      setStage("Lendo as narrações...");
      const SR = 48000;
      const actx = new AudioContext();
      const bufs: (AudioBuffer | null)[] = [];
      for (const s of scenes) {
        if (!s.audioUrl) { bufs.push(null); continue; }
        try { bufs.push(await actx.decodeAudioData(await (await fetch(s.audioUrl)).arrayBuffer())); } catch { bufs.push(null); }
      }

      // 2) linha do tempo: cada cena dura o maior valor entre a cena e a narração real, sem sobreposição
      let t0 = 0;
      const plan = scenes.map((s, index) => {
        const real = bufs[index]?.duration ?? s.audioDuration ?? 0;
        const len = sceneLen === "audio" && real > 0 ? Math.max(1.5, real + LEAD + 0.25) : Math.max(s.duration, real + LEAD + 0.25);
        const cueTotal = s.audioDuration ?? s.duration;
        const scale = bufs[index] && cueTotal > 0 ? real / cueTotal : 1; // ajusta as legendas à duração real
        const p = { ...s, index, start: t0, len, scale };
        t0 += len; return p;
      });
      const total = t0;

      // 3) imagens
      setStage("Carregando imagens...");
      const imgs: (ImageBitmap | null)[] = [];
      for (const s of plan) {
        try { const r = await fetch(s.imageUrl as string); if (!r.ok) throw new Error(); imgs.push(await createImageBitmap(await r.blob())); } catch { imgs.push(null); }
      }

      // 4) mixagem de áudio
      setStage("Misturando o áudio...");
      const off = new OfflineAudioContext(2, Math.ceil(total * SR), SR);
      plan.forEach((s, i) => {
        const nb = bufs[i]; if (!nb) return;
        const src = off.createBufferSource(); src.buffer = nb; src.connect(off.destination); src.start(s.start + LEAD);
      });
      if (music?.url) {
        try {
          const mbuf = await actx.decodeAudioData(await (await fetch(music.url)).arrayBuffer());
          const src = off.createBufferSource(); src.buffer = mbuf; src.loop = true;
          const g = off.createGain(); const v = volume / 100;
          g.gain.setValueAtTime(v, 0); g.gain.setValueAtTime(v, Math.max(0, total - 2)); g.gain.linearRampToValueAtTime(0, total);
          src.connect(g); g.connect(off.destination); src.start(0);
        } catch { setMsg("Não foi possível ler a música; o vídeo será exportado sem ela."); }
      }
      const mixed = await off.startRendering(); actx.close();
      if (cancel.current) throw new Error("Exportação cancelada.");

      // 4) vídeo
      const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
      const bitrate = Math.round(W * H * FPS * (quality === "high" ? 0.15 : 0.1));
      const output = new mb.Output({ format: new mb.Mp4OutputFormat(), target: new mb.BufferTarget() });
      const vsrc = new mb.CanvasSource(canvas, { codec: "avc", bitrate });
      const asrc = new mb.AudioBufferSource({ codec: "aac", bitrate: 128000 });
      output.addVideoTrack(vsrc, { frameRate: FPS });
      output.addAudioTrack(asrc);
      await output.start();
      await asrc.add(mixed);

      setStage("Gerando o vídeo...");
      const frames = Math.ceil(total * FPS); let si = 0;
      for (let i = 0; i < frames; i++) {
        if (cancel.current) throw new Error("Exportação cancelada.");
        const time = i / FPS;
        while (si < plan.length - 1 && time >= plan[si].start + plan[si].len) si++;
        const p = plan[si]; const local = time - p.start; const img = imgs[si];
        ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H);
        if (img) {
          const prog = local / p.len; const mode = p.media_type === "image" ? 0 : p.index % 2 === 0 ? 1 : -1;
          const z = mode === 0 ? 1 : mode === 1 ? 1 + 0.12 * prog : 1.12 - 0.12 * prog;
          const sc = Math.max(W / img.width, H / img.height) * z; const dw = img.width * sc; const dh = img.height * sc;
          ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
        }
        if (transition === "fade" && local < 0.3) { ctx.globalAlpha = 1 - local / 0.3; ctx.fillStyle = "#000"; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1; }
        const tt = (local - LEAD) / p.scale; const cue = (p.caption_cues ?? []).find((c) => tt >= c.start && tt < c.end);
        if (cue) drawCaption(ctx, W, H, cue, tt, st);
        await vsrc.add(time, 1 / FPS);
        if (i % 10 === 0) { setProgress(Math.round((i / frames) * 100)); await new Promise((r) => setTimeout(r, 0)); }
      }
      setStage("Finalizando o arquivo MP4...");
      await output.finalize();
      const buffer: ArrayBuffer | null = output.target.buffer;
      if (!buffer || buffer.byteLength < 1000) throw new Error("O arquivo gerado está vazio. A exportação não foi concluída.");
      const blob = new Blob([buffer], { type: "video/mp4" });
      const url = URL.createObjectURL(blob);

      // 5) salvar na nuvem (quando couber)
      let saved = false;
      if (blob.size <= 50 * 1024 * 1024) {
        const path = `users/${userId}/projects/${projectId}/exports/${Date.now()}.mp4`;
        const up = await sb.storage.from("project-files").upload(path, blob, { contentType: "video/mp4" });
        if (!up.error) { saved = true; await sb.from("render_jobs").update({ status: "completed", output_path: path, completed_at: new Date().toISOString() }).eq("id", jobId as string); }
      }
      if (!saved) await sb.from("render_jobs").update({ status: "completed", completed_at: new Date().toISOString(), error_message: "Arquivo não salvo na nuvem (maior que 50 MB ou erro no envio)." }).eq("id", jobId as string);
      await sb.from("projects").update({ status: "completed" }).eq("id", projectId);
      setResult({ url, size: blob.size, saved }); setProgress(100); setStage("");
    } catch (e: any) {
      const m = e?.message ?? "Erro desconhecido na exportação.";
      setMsg(m); setStage("");
      if (jobId) await sb.from("render_jobs").update({ status: m.includes("cancelada") ? "cancelled" : "failed", error_message: m, completed_at: new Date().toISOString() }).eq("id", jobId);
      await sb.from("projects").update({ status: prevStatus }).eq("id", projectId);
    }
    setBusy(false);
  }

  const dm = dims(aspect, resolution);
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
        <div className="mb-2 font-medium">Antes de exportar</div>
        {check.map(([label, have, appr]) => (
          <p key={label} className={have < n ? "text-amber-400" : "text-zinc-300"}>{label}: {have} de {n} cenas{label !== "Legendas" ? ` (${appr} aprovadas)` : ""}{have < n ? " — as cenas sem " + label.toLowerCase() + " ficarão sem esse elemento" : ""}</p>
        ))}
        <p className="mt-2 text-xs text-zinc-500">Formato {aspect} · {resolution} ({dm.w}x{dm.h}) · {FPS} quadros por segundo. Na opção recomendada, cada imagem dura o tempo da sua própria narração, sem silêncio sobrando.</p>
      </div>

      <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
        <div className="font-medium">Música de fundo (opcional)</div>
        {music ? (
          <div className="flex flex-wrap items-center gap-3">
            {music.url && <audio controls src={music.url} className="h-8" />}
            <span className="text-xs text-zinc-400">{music.name}</span>
            <button className="btn2 text-red-400" disabled={busy} onClick={removeMusic}>Remover</button>
          </div>
        ) : (
          <label className="btn2 inline-block cursor-pointer">Enviar música (MP3, WAV ou M4A)
            <input type="file" accept="audio/mpeg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a" className="hidden" disabled={busy} onChange={(e) => { uploadMusic(e.target.files?.[0]); e.target.value = ""; }} />
          </label>
        )}
        <label className="block text-xs text-zinc-400">Volume da música: {volume}%<input type="range" min={0} max={60} value={volume} onChange={(e) => setVolume(Number(e.target.value))} className="w-full max-w-xs" /></label>
        <p className="text-xs text-zinc-500">Use apenas músicas que você tem direito de usar. A música repete até o fim do vídeo e some aos poucos nos últimos 2 segundos.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
        <label className="text-xs text-zinc-400">Transição entre cenas
          <select className="input mt-1" value={transition} onChange={(e) => setTransition(e.target.value as "cut" | "fade")} disabled={busy}><option value="fade">Aparecer do preto</option><option value="cut">Corte seco</option></select></label>
        <label className="text-xs text-zinc-400">Qualidade
          <select className="input mt-1" value={quality} onChange={(e) => setQuality(e.target.value as "normal" | "high")} disabled={busy}><option value="normal">Normal</option><option value="high">Alta (arquivo maior)</option></select></label>
        <label className="text-xs text-zinc-400">Duração das cenas
          <select className="input mt-1" value={sceneLen} onChange={(e) => setSceneLen(e.target.value as "audio" | "max")} disabled={busy}><option value="audio">Seguir a narração (recomendado)</option><option value="max">Maior entre cena e narração</option></select></label>
        <button className="btn" disabled={busy || !n} onClick={render}>{busy ? "Exportando..." : "Exportar MP4"}</button>
        {busy && <button className="btn2" onClick={() => { cancel.current = true; }}>Cancelar</button>}
      </div>

      {busy && (
        <div className="space-y-1">
          <div className="h-2 w-full overflow-hidden rounded bg-zinc-800"><div className="h-2 bg-violet-500" style={{ width: progress + "%" }} /></div>
          <p className="text-xs text-zinc-400">{stage} {progress > 0 && progress < 100 ? progress + "%" : ""} — mantenha esta aba aberta.</p>
        </div>
      )}
      {msg && <p className="text-sm text-amber-400">{msg}</p>}

      {result && (
        <div className="space-y-2 rounded-xl border border-emerald-700 bg-zinc-900/60 p-4">
          <p className="text-sm text-emerald-400">Exportação concluída: arquivo MP4 de {(result.size / 1048576).toFixed(1)} MB. {result.saved ? "Também foi salvo na sua conta." : "Não foi salvo na nuvem; baixe agora."}</p>
          <video controls src={result.url} className="max-h-[28rem] rounded-lg border border-zinc-700" />
          <a className="btn inline-block" href={result.url} download={(title || "video") + ".mp4"}>Baixar MP4</a>
        </div>
      )}

      {past.length > 0 && (
        <div className="space-y-1 text-sm">
          <div className="font-medium">Exportações anteriores</div>
          {past.map((x) => x.url && (<p key={x.id}><a className="text-violet-400 underline" href={x.url} target="_blank" rel="noreferrer">{new Date(x.created_at).toLocaleString("pt-BR")}</a></p>))}
        </div>
      )}
    </div>
  );
}
