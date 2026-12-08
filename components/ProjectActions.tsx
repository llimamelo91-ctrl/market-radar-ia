"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/client";
const FOLDERS = ["images", "videos", "audio", "subtitles", "thumbnails", "exports"];
export default function ProjectActions({ id, userId, archived }: { id: string; userId: string; archived: boolean }) {
  const router = useRouter(); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function run(fn: () => Promise<string | null>) {
    setBusy(true); setErr(""); const e = await fn(); if (e) setErr(e); else router.refresh(); setBusy(false);
  }
  const sb = supabaseBrowser();
  const archive = () => run(async () => {
    const { error } = await sb.from("projects").update({ status: archived ? "created" : "archived" }).eq("id", id);
    return error?.message ?? null;
  });
  const duplicate = () => run(async () => {
    const { data: p, error } = await sb.from("projects").select("*").eq("id", id).single();
    if (error || !p) return error?.message ?? "Projeto não encontrado";
    const { id: _i, created_at, updated_at, ...rest } = p;
    const { error: e2 } = await sb.from("projects").insert({ ...rest, title: (p.title || p.topic) + " (cópia)", status: "created", thumbnail_path: null });
    return e2?.message ?? null;
  });
  const remove = () => run(async () => {
    if (!confirm("Excluir este projeto e todos os seus arquivos? Esta ação não pode ser desfeita.")) return null;
    const base = `users/${userId}/projects/${id}`;
    for (const f of FOLDERS) {
      const { data } = await sb.storage.from("project-files").list(`${base}/${f}`, { limit: 1000 });
      if (data?.length) await sb.storage.from("project-files").remove(data.map((o) => `${base}/${f}/${o.name}`));
    }
    const { error } = await sb.from("projects").delete().eq("id", id);
    return error?.message ?? null;
  });
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <a className="btn2" href={`/projects/${id}`}>Abrir</a>
        <button className="btn2" disabled={busy} onClick={duplicate}>Duplicar</button>
        <button className="btn2" disabled={busy} onClick={archive}>{archived ? "Desarquivar" : "Arquivar"}</button>
        <button className="btn2 text-red-400" disabled={busy} onClick={remove}>Excluir</button>
      </div>
      {err && <p className="mt-2 text-xs text-red-400">{err}</p>}
    </div>
  );
}
