"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
const opt = (a: string[]) => a.map((x) => <option key={x}>{x}</option>);
export default function NewProject() {
  const router = useRouter(); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"ai" | "own">("ai");
  const [presets, setPresets] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { supabaseBrowser().from("style_presets").select("id,name").order("created_at").then(({ data }) => setPresets((data ?? []) as { id: string; name: string }[])); }, []);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setErr("");
    const f = new FormData(e.currentTarget); const g = (k: string) => String(f.get(k) ?? "").trim();
    const own = mode === "own";
    const script = own ? g("own_script") : "";
    if (own && !script) { setErr("Cole o seu roteiro."); setBusy(false); return; }
    if (own && script.length > 6000) { setErr("O roteiro passa de 6.000 caracteres. Divida em partes."); setBusy(false); return; }
    const words = script.split(/\s+/).filter(Boolean).length;
    const dur = own ? Math.max(10, Math.round(words / 2.5)) : g("duration") === "custom" ? Number(g("custom")) : Number(g("duration"));
    if (!dur || dur <= 0) { setErr("Informe uma duração válida em segundos."); setBusy(false); return; }
    const sb = supabaseBrowser(); const { data: { user } } = await sb.auth.getUser();
    const { data, error } = await sb.from("projects").insert({
      user_id: user!.id, topic: g("topic") || script.slice(0, 80), title: g("title") || null, content_type: g("content_type"),
      visual_style: g("visual_style"), tone: g("tone"), aspect_ratio: g("aspect_ratio"),
      target_duration: dur, resolution: g("resolution"), language: "pt-BR", style_preset_id: g("style_preset") || null, own_script: own ? script : null, character_description: g("character_description") || null,
    }).select("id").single();
    if (error) { setErr("Erro ao criar projeto: " + error.message); setBusy(false); return; }
    router.push(`/projects/${data.id}`);
  }
  return (
    <form onSubmit={submit} className="max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Novo projeto</h1>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="radio" checked={mode === "ai"} onChange={() => setMode("ai")} />A IA escreve o roteiro</label>
        <label className="flex items-center gap-2"><input type="radio" checked={mode === "own"} onChange={() => setMode("own")} />Tenho o meu roteiro</label>
      </div>
      {mode === "own" && (
        <label className="block text-sm">Cole o seu roteiro (até 6.000 caracteres)<textarea name="own_script" rows={10} className="input mt-1" placeholder="Cole aqui o texto completo da narração. O app divide em cenas sem mudar as suas palavras." /></label>
      )}
      <label className="block text-sm">{mode === "own" ? "Tema ou título do vídeo (opcional)" : "Tema do vídeo"}<textarea name="topic" required={mode === "ai"} rows={mode === "own" ? 1 : 3} className="input mt-1" placeholder="Ex.: Os mistérios do Triângulo das Bermudas" /></label>
      <label className="block text-sm">Título (opcional; a IA poderá sugerir na próxima fase)<input name="title" className="input mt-1" /></label>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">Tipo de conteúdo<select name="content_type" className="input mt-1">{opt(["Curiosidades","Mistérios","Documentário","História","Ciência","Atualidades","E se?","Educação","Outros"])}</select></label>
        <label className="text-sm">Estilo visual<select name="visual_style" className="input mt-1">{opt(["Documentário cinematográfico","Realista","Animação 2D","Animação 3D","Ilustração","Mistura de imagens e vídeos","Personalizado"])}</select></label>
        <label className="text-sm">Formato<select name="aspect_ratio" className="input mt-1"><option value="9:16">Vertical 9:16</option><option value="16:9">Horizontal 16:9</option><option value="1:1">Quadrado 1:1</option></select></label>
        <label className="text-sm">Resolução<select name="resolution" className="input mt-1"><option value="720p">720p</option><option value="1080p">1080p</option></select></label>
        <label className="text-sm">Duração<select name="duration" className="input mt-1" defaultValue="60">{[30,45,60,90,120].map((d) => <option key={d} value={d}>{d} s</option>)}<option value="custom">Personalizada</option></select></label>
        <label className="text-sm">Se personalizada (segundos)<input name="custom" type="number" min={5} className="input mt-1" /></label>
        <label className="text-sm">Tom<select name="tone" className="input mt-1">{opt(["Misterioso","Emocionante","Informativo","Jornalístico","Dramático","Descontraído"])}</select></label>
      </div>
      {mode === "own" && <p className="text-xs text-zinc-500">No modo &quot;Tenho o meu roteiro&quot;, a duração é calculada pelo tamanho do texto (cerca de 2,5 palavras por segundo).</p>}
      <label className="block text-sm">Descrição dos personagens (opcional, para animação)<textarea name="character_description" rows={3} maxLength={600} className="input mt-1" placeholder="Ex.: João: homem de cabeça redonda branca, camisa azul. Maria: mulher de cabeça redonda branca, vestido vermelho." /></label>
      <p className="-mt-2 text-xs text-zinc-500">A descrição é somada ao prompt de cada imagem para manter os personagens parecidos. Escreva em inglês e curto (até 600 caracteres) para o gerador entender melhor.</p>
      <label className="block text-sm">Modelo de estilo (opcional; cadastre em &quot;Modelos de estilo&quot;)<select name="style_preset" className="input mt-1"><option value="">Nenhum</option>{presets.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      {err && <p className="text-sm text-red-400">{err}</p>}
      <button className="btn" disabled={busy}>Criar projeto</button>
    </form>
  );
}
