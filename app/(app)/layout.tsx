import Link from "next/link";
import SignOut from "@/components/SignOut";
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="flex shrink-0 flex-col gap-2 border-b border-zinc-800 bg-zinc-950/50 p-4 md:w-56 md:border-b-0 md:border-r">
        <div className="mb-2 text-lg font-semibold"><span className="text-violet-400">VIDEO IA</span> STUDIO</div>
        <Link href="/" className="rounded-lg px-3 py-2 text-sm hover:bg-zinc-800">Dashboard</Link>
        <Link href="/projects/new" className="rounded-lg px-3 py-2 text-sm hover:bg-zinc-800">Novo projeto</Link>
        <Link href="/styles" className="rounded-lg px-3 py-2 text-sm hover:bg-zinc-800">Modelos de estilo</Link>
        <div className="mt-auto pt-4"><SignOut /></div>
      </aside>
      <main className="flex-1 p-4 md:p-8">{children}</main>
    </div>
  );
}
