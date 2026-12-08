"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
export default function Login() {
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  const [msg, setMsg] = useState(""); const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg("");
    const sb = supabaseBrowser();
    if (mode === "in") {
      const { error } = await sb.auth.signInWithPassword({ email, password });
      if (error) setMsg("Não foi possível entrar: " + error.message); else window.location.href = "/";
    } else {
      const { data, error } = await sb.auth.signUp({ email, password });
      if (error) setMsg("Não foi possível criar a conta: " + error.message);
      else if (data.session) window.location.href = "/";
      else setMsg("Conta criada. Confirme o e-mail enviado para você e depois entre.");
    }
    setBusy(false);
  }
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6">
        <h1 className="text-xl font-semibold"><span className="text-violet-400">VIDEO IA</span> STUDIO</h1>
        <input className="input" type="email" required placeholder="E-mail" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input className="input" type="password" required minLength={6} placeholder="Senha (mín. 6 caracteres)" value={password} onChange={(e) => setPassword(e.target.value)} />
        {msg && <p className="text-sm text-amber-400">{msg}</p>}
        <button className="btn w-full" disabled={busy}>{mode === "in" ? "Entrar" : "Criar conta"}</button>
        <button type="button" className="w-full text-xs text-zinc-400 hover:text-zinc-200" onClick={() => setMode(mode === "in" ? "up" : "in")}>
          {mode === "in" ? "Não tem conta? Criar conta" : "Já tem conta? Entrar"}
        </button>
      </form>
    </main>
  );
}
