"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

type Preset = { id: string; name: string; image_prompt: string; master_prompt: string };

export default function Styles() {
  const sb = supabaseBrowser();
  const [list, setList] = useState<Preset[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const { data, error } = await sb.from("style_presets").select("*").order("created_at");
    if (error) setMsg("Erro ao carregar: " + error.message); else setList((data ?? []) as Preset[]);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (id: string, patch: Partial<Preset>) => setList((p) => p.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  async function add() {
    setBusy(true); setMsg("");
    const { data: { user } } = await sb.auth.getUser();
    const { error } = await sb.from("style_presets").insert({ user_id: user!.id, name: "Novo modelo" });
    if (error) setMsg("Erro ao criar: " + error.message);
    await load(); setBusy(false);
  }
  async function save(p: Preset) {
    setBusy(true); setMsg("");
    const { error } = await sb.from("style_presets").update({ name: p.name.trim() || "Sem nome", image_prompt: p.image_prompt, master_prompt: p.master_prompt }).eq("id", p.id);
    setMsg(error ? "Erro ao salvar: " + error.message : "Modelo \"" + p.name + "\" salvo.");
    setBusy(false);
  }
  async function remove(p: Preset) {
    if (!confirm("Excluir o modelo \"" + p.name + "\"? Os projetos que o usam ficam sem modelo.")) return;
    setBusy(true); setMsg("");
    const { error } = await sb.from("style_presets").delete().eq("id", p.id);
    if (error) setMsg("Erro ao excluir: " + error.message);
    await load(); setBusy(false);
  }

  return (
    <div className="max-w-3xl space-y-5">
      <h1 className="text-2xl font-semibold">Modelos de estilo</h1>
      <p className="text-sm text-zinc-400">Crie um modelo uma vez (por exemplo, &quot;2D cabeça redonda branca&quot;) e escolha ao criar cada projeto.</p>
      <ul className="list-disc space-y-1 pl-5 text-xs text-zinc-400">
        <li><b>Prompt padrão das imagens:</b> estilo visual e descrição do personagem. É somado ao prompt de cada cena na hora de gerar a imagem. Escreva em inglês e mantenha curto (até uns 600 caracteres); textos muito longos podem ser cortados pelo gerador.</li>
        <li><b>Prompt master:</b> instruções para a IA que escreve o roteiro (tom, jeito de narrar, regras). Pode ser em português.</li>
      </ul>
      {list.length === 0 && <p className="text-sm text-zinc-500">Nenhum modelo ainda.</p>}
      {list.map((p) => (
        <div key={p.id} className="space-y-2 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <label className="block text-xs text-zinc-400">Nome<input className="input mt-1" value={p.name} onChange={(e) => edit(p.id, { name: e.target.value })} /></label>
          <label className="block text-xs text-zinc-400">Prompt padrão das imagens (estilo + personagem)<textarea className="input mt-1" rows={5} value={p.image_prompt} onChange={(e) => edit(p.id, { image_prompt: e.target.value })} /></label>
          <label className="block text-xs text-zinc-400">Prompt master (instruções para o roteiro)<textarea className="input mt-1" rows={6} value={p.master_prompt} onChange={(e) => edit(p.id, { master_prompt: e.target.value })} /></label>
          <div className="flex gap-2">
            <button className="btn" disabled={busy} onClick={() => save(p)}>Salvar</button>
            <button className="btn2 text-red-400" disabled={busy} onClick={() => remove(p)}>Excluir</button>
          </div>
        </div>
      ))}
      <button className="btn2" disabled={busy} onClick={add}>+ Novo modelo</button>
      {msg && <p className="text-sm text-amber-400">{msg}</p>}
    </div>
  );
}
