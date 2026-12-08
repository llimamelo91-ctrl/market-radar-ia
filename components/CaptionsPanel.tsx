"use client";
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

type Cue = { start: number; end: number; text: string };
type Scene = { id: string; scene_number: number; title: string | null; narration_text: string | null; duration: number; caption_cues: Cue[] | null; audioUrl: string | null; audioDuration: number | null; imageUrl: string | null };
export type CapStyle = { size: number; position: "top" | "middle" | "bottom"; color: string; highlight: string; outline: boolean; background: boolean; uppercase: boolean; highlightWords: boolean; animation: "none" | "fade" | "pop" };

const PRESETS: Record<string, CapStyle> = {
  tiktok: { size: 7, position: "middle", color: "#ffffff", highlight: "#facc15", outline: true, background: false, uppercase: true, highlightWords: true, animation: "pop" },
  reels: { size: 5.5, position: "bottom", color: "#ffffff", highlight: "#ffffff", outline: false, background: true, uppercase: false, highlightWords: false, animation: "fade" },
  shorts: { size: 6.5, position: "bottom", color: "#ffffff", highlight: "#22d3ee", outline: true, background: false, uppercase: true, highlightWords: true, animation: "none" },
};
const r2 = (n: number) => Math.round(n * 100) / 100;

// Divide o texto em frases curtas e distribui o tempo da narração proporcionalmente ao tamanho de cada trecho.
function makeCues(text: string, total: number): Cue[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length || total <= 0) return [];
  const chunks: string[][] = []; let cur: string[] = [];
  for (const w of words) {
    cur.push(w);
    if (cur.length >= 5 || /[.!?;:]$/.test(w) || (cur.length >= 3 && /,$/.test(w))) { chunks.push(cur); cur = []; }
  }
  if (cur.length) chunks.push(cur);
  if (chunks.length > 1 && chunks[chunks.length - 1].length === 1) { const l = chunks.pop() as string[]; chunks[chunks.length - 1].push(...l); }
  const lens = chunks.map((c) => c.join(" ").length); const sum = lens.reduce((a, b) => a + b, 0);
  let t = 0;
  return chunks.map((c, i) => {
    const start = r2(t); t += (total * lens[i]) / sum;
    return { start, end: i === chunks.length - 1 ? r2(total) : r2(t), text: c.join(" ") };
  });
}

export default function CaptionsPanel({ projectId, aspect, initialScenes, initialStyle }: { projectId: string; aspect: string; initialScenes: Scene[]; initialStyle: CapStyle | null }) {
  const sb = supabaseBrowser();
  const [scenes] = useState<Scene[]>(initialScenes);
  const [cues, setCuesState] = useState<Record<string, Cue[]>>(Object.fromEntries(initialScenes.map((s) => [s.id, s.caption_cues ?? []])));
  const [style, setStyle] = useState<CapStyle>({ ...PRESETS.tiktok, ...(initialStyle ?? {}) });
  const [sel, setSel] = useState<string | null>(initialScenes[0]?.id ?? null);
  const [t, setT] = useState(0);
  const [busy, setBusy] = useState(""); const [msg, setMsg] = useState("");
  const audioRef = useRef<HTMLAudioElement>(null);
  const must = (e: { message: string } | null) => { if (e) throw new Error(e.message); };
  async function run(label: string, fn: () => Promise<void>) {
    setBusy(label); setMsg("");
    try { await fn(); } catch (e: any) { setMsg(e?.message ?? "Erro desconhecido"); }
    setBusy("");
  }
  const total = (s: Scene) => s.audioDuration ?? s.duration;
  const setCues = (id: string, l: Cue[]) => setCuesState((p) => ({ ...p, [id]: l }));
  const upd = (id: string, i: number, patch: Partial<Cue>) => setCues(id, (cues[id] ?? []).map((c, k) => (k === i ? { ...c, ...patch } : c)));
  const num = (v: string) => { const n = parseFloat(v); return isFinite(n) ? n : 0; };

  const persist = async (s: Scene, list: Cue[]) => {
    const clean = [...list].sort((a, b) => a.start - b.start);
    for (const c of clean) {
      if (!c.text.trim()) throw new Error(`Cena ${s.scene_number}: há uma legenda sem texto.`);
      if (c.start < 0 || c.end <= c.start) throw new Error(`Cena ${s.scene_number}: o fim de cada legenda precisa ser maior que o início.`);
    }
    must((await sb.from("scenes").update({ caption_cues: clean }).eq("id", s.id)).error);
    setCues(s.id, clean);
  };
  const save = (s: Scene) => run("save" + s.id, async () => { await persist(s, cues[s.id] ?? []); setMsg("Legendas da cena " + s.scene_number + " salvas."); });
  const genScene = (s: Scene) => run("gen" + s.id, async () => {
    if ((cues[s.id] ?? []).length && !confirm("Substituir as legendas desta cena por novas legendas automáticas?")) return;
    const list = makeCues(s.narration_text ?? "", total(s));
    if (!list.length) throw new Error("Esta cena não tem texto de narração.");
    await persist(s, list);
  });
  const genAll = () => run("all", async () => {
    const todo = scenes.filter((s) => !(cues[s.id] ?? []).length && s.narration_text?.trim());
    if (!todo.length) { setMsg("Todas as cenas já têm legendas."); return; }
    for (const s of todo) await persist(s, makeCues(s.narration_text ?? "", total(s)));
    setMsg(`Legendas criadas para ${todo.length} cena(s).`);
  });
  const saveStyle = () => run("style", async () => { must((await sb.from("projects").update({ subtitle_style: style }).eq("id", projectId)).error); setMsg("Estilo salvo."); });
  const st = (patch: Partial<CapStyle>) => setStyle((p) => ({ ...p, ...patch }));

  const cur = scenes.find((s) => s.id === sel) ?? null;
  const curCues = cur ? cues[cur.id] ?? [] : [];
  const active = curCues.find((c) => t >= c.start && t < c.end);
  const words = active ? active.text.split(" ") : [];
  const hi = active ? Math.min(words.length - 1, Math.floor(((t - active.start) / (active.end - active.start)) * words.length)) : -1;
  const shadow = "-0.06em -0.06em 0 #000, 0.06em -0.06em 0 #000, -0.06em 0.06em 0 #000, 0.06em 0.06em 0 #000";
  const pos = style.position === "top" ? { top: "8%" } : style.position === "middle" ? { top: "50%", transform: "translateY(-50%)" } : { bottom: "10%" };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
        <div className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 text-sm">
          <div className="font-medium">Estilo das legendas</div>
          <div className="flex gap-2">{Object.keys(PRESETS).map((k) => <button key={k} className="btn2" onClick={() => setStyle(PRESETS[k])}>{k === "tiktok" ? "TikTok" : k === "reels" ? "Reels" : "Shorts"}</button>)}</div>
          <label className="block text-xs text-zinc-400">Tamanho ({style.size}% da largura)<input type="range" min={3} max={10} step={0.5} value={style.size} onChange={(e) => st({ size: num(e.target.value) })} className="w-full" /></label>
          <label className="block text-xs text-zinc-400">Posição<select className="input mt-1" value={style.position} onChange={(e) => st({ position: e.target.value as CapStyle["position"] })}><option value="top">Topo</option><option value="middle">Meio</option><option value="bottom">Embaixo</option></select></label>
          <div className="flex gap-3 text-xs text-zinc-400">
            <label>Cor<input type="color" value={style.color} onChange={(e) => st({ color: e.target.value })} className="ml-1 h-6 w-8 align-middle" /></label>
            <label>Destaque<input type="color" value={style.highlight} onChange={(e) => st({ highlight: e.target.value })} className="ml-1 h-6 w-8 align-middle" /></label>
          </div>
          <label className="block text-xs text-zinc-400">Animação de entrada<select className="input mt-1" value={style.animation} onChange={(e) => st({ animation: e.target.value as CapStyle["animation"] })}><option value="none">Nenhuma</option><option value="fade">Aparecer</option><option value="pop">Pulo</option></select></label>
          {([["outline", "Contorno"], ["background", "Fundo escuro"], ["uppercase", "Maiúsculas"], ["highlightWords", "Destacar a palavra falada"]] as [keyof CapStyle, string][]).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-xs text-zinc-300"><input type="checkbox" checked={style[k] as boolean} onChange={(e) => st({ [k]: e.target.checked } as Partial<CapStyle>)} />{label}</label>
          ))}
          <button className="btn w-full" disabled={!!busy} onClick={saveStyle}>Salvar estilo</button>
        </div>

        <div className="space-y-3">
          <div className="mx-auto w-full max-w-sm overflow-hidden rounded-xl border border-zinc-700 bg-black" style={{ aspectRatio: aspect.replace(":", " / "), containerType: "inline-size", position: "relative" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {cur?.imageUrl && <img src={cur.imageUrl} alt="Cena" className="absolute inset-0 h-full w-full object-cover" />}
            {active && (
              <div key={cur?.id + ":" + curCues.indexOf(active)} className={"absolute left-0 right-0 px-[6%] text-center font-extrabold leading-tight " + (style.animation === "pop" ? "cap-pop" : style.animation === "fade" ? "cap-fade" : "")} style={{ ...pos, fontSize: `${style.size}cqw` }}>
                <span style={{ background: style.background ? "rgba(0,0,0,.65)" : "transparent", padding: style.background ? "0.1em 0.3em" : 0, borderRadius: "0.2em", textShadow: style.outline ? shadow : "none", textTransform: style.uppercase ? "uppercase" : "none" }}>
                  {words.map((w, i) => <span key={i} style={{ color: style.highlightWords && i === hi ? style.highlight : style.color }}>{w}{i < words.length - 1 ? " " : ""}</span>)}
                </span>
              </div>
            )}
          </div>
          {cur?.audioUrl
            ? <audio ref={audioRef} controls src={cur.audioUrl} className="w-full" onTimeUpdate={(e) => setT(e.currentTarget.currentTime)} />
            : cur && <label className="block text-xs text-zinc-400">Sem narração nesta cena. Mova para ver as legendas ({t.toFixed(1)}s)<input type="range" min={0} max={total(cur)} step={0.1} value={t} onChange={(e) => setT(num(e.target.value))} className="w-full" /></label>}
          <p className="text-center text-xs text-zinc-500">Prévia da cena {cur?.scene_number ?? "—"}. Toque a narração para ver as legendas e o destaque das palavras.</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button className="btn" disabled={!!busy} onClick={genAll}>{busy === "all" ? "Gerando..." : "Gerar legendas das cenas sem legenda"}</button>
        <span className="text-xs text-zinc-400">O tempo de cada frase é calculado a partir da duração real da narração e do tamanho do texto. É uma estimativa: ajuste na lista abaixo, se precisar.</span>
      </div>

      {scenes.map((s) => (
        <div key={s.id} className={"space-y-2 rounded-xl border p-4 " + (sel === s.id ? "border-violet-500" : "border-zinc-800") + " bg-zinc-900/60"}>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span><span className="text-violet-400">#{s.scene_number}</span> {s.title} <span className="text-xs text-zinc-500">· {total(s)}s {s.audioDuration ? "(narração)" : "(duração da cena)"}</span></span>
            <button className="btn2" onClick={() => { setSel(s.id); setT(0); }}>Pré-visualizar</button>
          </div>
          <p className="text-xs text-zinc-400">{s.narration_text}</p>
          {(cues[s.id] ?? []).map((c, i) => (
            <div key={i} className="flex flex-wrap gap-2">
              <input className="input w-20" type="number" step={0.1} min={0} value={c.start} onChange={(e) => upd(s.id, i, { start: num(e.target.value) })} title="Início (s)" />
              <input className="input w-20" type="number" step={0.1} min={0} value={c.end} onChange={(e) => upd(s.id, i, { end: num(e.target.value) })} title="Fim (s)" />
              <input className="input min-w-[12rem] flex-1" value={c.text} onChange={(e) => upd(s.id, i, { text: e.target.value })} />
              <button className="btn2 text-red-400" onClick={() => setCues(s.id, (cues[s.id] ?? []).filter((_, k) => k !== i))}>✕</button>
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <button className="btn2" disabled={!!busy} onClick={() => genScene(s)}>{busy === "gen" + s.id ? "Gerando..." : (cues[s.id] ?? []).length ? "Refazer automaticamente" : "Gerar legendas"}</button>
            <button className="btn2" disabled={!!busy} onClick={() => { const l = cues[s.id] ?? []; const st0 = l.length ? l[l.length - 1].end : 0; setCues(s.id, [...l, { start: st0, end: r2(st0 + 1), text: "" }]); }}>+ Legenda</button>
            <button className="btn" disabled={!!busy} onClick={() => save(s)}>{busy === "save" + s.id ? "Salvando..." : "Salvar legendas"}</button>
          </div>
        </div>
      ))}
      {msg && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border border-amber-500 bg-zinc-900 p-3 text-sm text-amber-300 shadow-lg">
          <div className="flex items-start gap-3"><span className="flex-1">{msg}</span><button className="text-zinc-400 hover:text-zinc-200" onClick={() => setMsg("")} aria-label="Fechar">✕</button></div>
        </div>
      )}
    </div>
  );
}
