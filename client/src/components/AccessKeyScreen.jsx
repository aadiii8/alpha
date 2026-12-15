import { useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { verifyAccessKey } from "../api.js";

export default function AccessKeyScreen({ initialMessage = "", onUnlocked }) {
  const [keyInput, setKeyInput] = useState("");
  const [error, setError] = useState(initialMessage);
  const [isChecking, setIsChecking] = useState(false);
  const [isSlowWake, setIsSlowWake] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isChecking) return;

    setError("");
    setIsChecking(true);
    setIsSlowWake(false);

    const wakeTimer = setTimeout(() => setIsSlowWake(true), 2500);

    try {
      await verifyAccessKey(keyInput);
      onUnlocked();
    } catch (err) {
      setError(err.message || "Invalid access key.");
    } finally {
      clearTimeout(wakeTimer);
      setIsChecking(false);
      setIsSlowWake(false);
    }
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-slate-950 px-4 text-slate-100">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
            <KeyRound className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">Enter access key</h1>
            <p className="text-xs text-slate-400">
              Alpha — Grounded RAG Knowledge Assistant
            </p>
          </div>
        </div>

        <p className="mb-4 text-xs leading-relaxed text-slate-300">
          This deployment is protected by an access key. Enter the key provided by the owner to unlock uploads, documents, and chat.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="alpha-access-key"
              className="mb-1.5 block text-xs font-medium text-slate-300"
            >
              Access key
            </label>
            <input
              id="alpha-access-key"
              type="password"
              autoFocus
              value={keyInput}
              onChange={(e) => setKeyInput(e.target.value)}
              placeholder="Enter access key..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {error}
            </div>
          )}

          {isSlowWake && (
            <p className="text-xs text-amber-300">
              Server is waking up, this can take up to a minute on the free plan.
            </p>
          )}

          <button
            type="submit"
            disabled={isChecking || !keyInput.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isChecking && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {isChecking ? "Checking..." : "Unlock Alpha"}
          </button>
        </form>
      </div>
    </div>
  );
}
