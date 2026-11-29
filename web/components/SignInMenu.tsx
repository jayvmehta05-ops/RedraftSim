"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { reportError } from "@/lib/report";
import GoogleSignIn from "./GoogleSignIn";

const RETURN_KEY = "redraft.signInFrom";

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  );
}

/**
 * "Sign in" button with a small menu: Google, or email (a one-time link, plus a 6-digit code when the email
 * template includes one). No passwords. Signing in only syncs leagues and settings across devices.
 */
export default function SignInMenu({ sb, googleFallback }: { sb: SupabaseClient; googleFallback: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "verifying" | "error">("idle");
  const [msg, setMsg] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  // Close when tapping outside or pressing Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent | TouchEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("touchstart", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("touchstart", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);

  const sendLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const addr = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) { setState("error"); setMsg("That doesn't look like an email address."); return; }
    setState("sending");
    setMsg(null);
    sessionStorage.setItem(RETURN_KEY, window.location.pathname);
    const { error } = await sb.auth.signInWithOtp({ email: addr, options: { emailRedirectTo: window.location.origin, shouldCreateUser: true } });
    if (error) {
      setState("error");
      setMsg(/rate|limit|too many/i.test(error.message)
        ? "Too many sign-in emails right now. Try again in a few minutes, or use Google."
        : "Couldn't send the email. Check the address and try again.");
      reportError(error, "email sign-in");
      return;
    }
    setState("sent");
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = code.replace(/\D/g, "");
    if (token.length < 6) return;
    setState("verifying");
    const { error } = await sb.auth.verifyOtp({ email: email.trim(), token, type: "email" });
    if (error) { setState("sent"); setMsg("That code didn't work. Check the latest email, or tap the link in it."); return; }
    setOpen(false); // AccountButton picks up the new session
  };

  return (
    <div ref={box} className="relative shrink-0">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-haspopup="dialog"
        className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100">
        <PersonIcon /><span className="hidden sm:inline">Sign in</span>
      </button>
      {open && (
        <div role="dialog" aria-label="Sign in" className="ff-pop fixed inset-x-4 top-16 z-50 rounded-xl bg-slate-900 p-4 text-sm shadow-xl ring-1 ring-slate-700 sm:absolute sm:inset-x-auto sm:top-full sm:right-0 sm:mt-2 sm:w-80">
          <div className="font-semibold text-white">Sign in to sync your leagues</div>
          <p className="mt-0.5 text-xs text-slate-400">Optional: your leagues and settings follow you to every device. No password needed.</p>
          <div className="mt-3 flex justify-center"><GoogleSignIn sb={sb} fallback={googleFallback} full /></div>
          <div className="my-3 flex items-center gap-2 text-[11px] text-slate-500"><span className="h-px flex-1 bg-slate-700" />or use your email<span className="h-px flex-1 bg-slate-700" /></div>
          {state === "sent" || state === "verifying" ? (
            <form onSubmit={verify} className="space-y-2">
              <p className="text-xs text-slate-300">Check <b className="text-white">{email.trim()}</b> for a sign-in link and tap it <b>on this device</b>. If the email has a 6-digit code, you can enter it here instead:</p>
              <div className="flex gap-2">
                <input value={code} onChange={(e) => setCode(e.target.value)} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" maxLength={10}
                  className="min-w-0 flex-1 rounded-md bg-slate-800 px-3 py-2 text-center tracking-widest text-white ring-1 ring-slate-700 placeholder:text-slate-600 focus:outline-none focus:ring-emerald-500" />
                <button type="submit" disabled={state === "verifying" || code.replace(/\D/g, "").length < 6}
                  className="rounded-md bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950 disabled:opacity-50">{state === "verifying" ? "…" : "Sign in"}</button>
              </div>
              {msg && <p className="text-xs text-rose-300">{msg}</p>}
              <button type="button" onClick={() => { setState("idle"); setCode(""); setMsg(null); }} className="text-[11px] text-slate-400 underline hover:text-white">Use a different email</button>
            </form>
          ) : (
            <form onSubmit={sendLink} className="space-y-2">
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" inputMode="email" placeholder="you@email.com"
                className="w-full rounded-md bg-slate-800 px-3 py-2 text-white ring-1 ring-slate-700 placeholder:text-slate-500 focus:outline-none focus:ring-emerald-500" />
              <button type="submit" disabled={state === "sending"}
                className="w-full rounded-md bg-emerald-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-60">
                {state === "sending" ? "Sending…" : "Email me a sign-in link"}
              </button>
              {msg && <p className="text-xs text-rose-300">{msg}</p>}
            </form>
          )}
        </div>
      )}
    </div>
  );
}
