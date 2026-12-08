import Link from "next/link";
import { supabaseServer } from "@/lib/supabase/server";
import ProjectActions from "@/components/ProjectActions";
import { STATUS, AWAITING, DONE, FAILED } from "@/lib/status";
export const dynamic = "force-dynamic";
export default async function Dashboard({ searchParams }: { searchParams: { q?: string; status?: string; from?: string } }) {
  const sb = supabaseServer();
  const { data: { user } } = await sb.auth.getUser();
  const { data: all, error } = await sb.from("projects").select("*").order("updated_at", { ascending: false });
  if (error) return <p className="text-red-400">Erro ao carregar projetos: {error.message}</p>;
  const list = (all ?? []).filter((p) =>
    (!searchParams.q || `${p.title ?? ""} ${p.topic}`.toLowerCase().includes(searchParams.q.toLowerCase())) &&
    (!searchParams.status || p.status === searchParams.status) &&
    (!searchParams.from || p.created_at >= searchParams.from));
  const n = (f: (s: string) => boolean) => (all ?? []).filter((p) => f(p.status)).length;
  const stats = [
    ["Vídeos finalizados", n((s) => DONE.includes(s))],
    ["Em andamento", n((s) => !DONE.includes(s) && !FAILED.includes(s) && s !== "archived" && !AWAITING.includes(s))],
    ["Aguardando aprovação", n((s) => AWAITING.includes(s))],
    ["Com falha", n((s) => FAILED.includes(s))],
  ];
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-semibold">Dashboard</h1>
        <Link href="/projects/new" className="btn">+ Novo projeto</Link></div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map(([l, v]) => (<div key={l as string} className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4"><div className="text-2xl font-semibold text-violet-400">{v}</div><div className="text-xs text-zinc-400">{l}</div></div>))}
      </div>
      <form className="flex flex-wrap gap-2">
        <input className="input max-w-xs" name="q" placeholder="Buscar por nome ou tema" defaultValue={searchParams.q} />
        <select className="input max-w-[14rem]" name="status" defaultValue={searchParams.status ?? ""}>
          <option value="">Todos os status</option>
          {Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input className="input max-w-[10rem]" type="date" name="from" defaultValue={searchParams.from} title="Criados a partir de" />
        <button className="btn2">Filtrar</button>
      </form>
      {list.length === 0 ? <p className="text-sm text-zinc-400">Nenhum projeto encontrado.</p> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((p) => (
            <div key={p.id} className="space-y-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
              <div><div className="font-medium">{p.title || p.topic}</div><div className="text-xs text-zinc-400">{p.topic}</div></div>
              <div className="text-xs text-zinc-400">{p.aspect_ratio} · {p.target_duration}s · {p.resolution} · criado em {new Date(p.created_at).toLocaleDateString("pt-BR")}<br />atualizado em {new Date(p.updated_at).toLocaleString("pt-BR")}</div>
              <span className="inline-block rounded-full bg-violet-500/15 px-2 py-0.5 text-xs text-violet-300">{STATUS[p.status] ?? p.status}</span>
              <ProjectActions id={p.id} userId={user!.id} archived={p.status === "archived"} />
            </div>))}
        </div>)}
    </div>
  );
}
