"use client";

import { useEffect, useState } from "react";

interface StackData {
  webIp: string;
  branch: string;
  sha: string;
  prNumber: string | null;
  postgres: {
    ok: boolean;
    host: string;
    serverAddr?: string;
    notes?: Array<{ id: number; note: string; created_at: string }>;
    error?: string;
  };
  redis: {
    ok: boolean;
    host: string;
    env?: string;
    hits?: number;
    error?: string;
  };
}

export function StackWidget() {
  const [data, setData] = useState<StackData | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  async function refresh() {
    const res = await fetch("/api/stack", { cache: "no-store" });
    if (res.ok) setData(await res.json());
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    setSaving(true);
    try {
      const res = await fetch("/api/stack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note: note.trim() }),
      });
      if (res.ok) {
        setData(await res.json());
        setNote("");
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="my-6 rounded-lg border border-neutral-300 dark:border-neutral-700 p-4 text-sm">
      <div className="flex items-center justify-between mb-3">
        <span className="font-semibold">Live 3-VM Subproject Stack</span>
        <button
          type="button"
          onClick={() => void refresh()}
          className="text-xs underline opacity-75 hover:opacity-100"
        >
          Refresh
        </button>
      </div>

      {!data ? (
        <p className="opacity-60">Connecting to sibling Postgres &amp; Redis VMs…</p>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-1.5 font-mono text-xs bg-neutral-100 dark:bg-neutral-900 p-3 rounded">
            <div>
              <strong>Web VM:</strong> {data.webIp} ({data.branch} @ {data.sha}
              {data.prNumber ? `, PR #${data.prNumber}` : ""})
            </div>
            <div>
              <strong>Redis VM:</strong> {data.redis.host} —{" "}
              {data.redis.ok
                ? `CONNECTED (vers:env=${data.redis.env}, vers:hits=${data.redis.hits})`
                : `ERROR: ${data.redis.error}`}
            </div>
            <div>
              <strong>Postgres VM:</strong> {data.postgres.host} —{" "}
              {data.postgres.ok
                ? `CONNECTED (server=${data.postgres.serverAddr}, ${data.postgres.notes?.length ?? 0} notes)`
                : `ERROR: ${data.postgres.error}`}
            </div>
          </div>

          <form onSubmit={onSubmit} className="flex gap-2">
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Write a note to this PR's isolated Postgres..."
              className="flex-1 rounded border border-neutral-300 dark:border-neutral-700 bg-transparent px-2.5 py-1.5 text-xs"
            />
            <button
              type="submit"
              disabled={saving || !note.trim()}
              className="rounded bg-neutral-900 dark:bg-neutral-100 text-white dark:text-black px-3 py-1.5 text-xs font-medium disabled:opacity-40"
            >
              {saving ? "Saving…" : "Save to Postgres"}
            </button>
          </form>

          {data.postgres.ok && data.postgres.notes && data.postgres.notes.length > 0 && (
            <ul className="space-y-1 text-xs">
              {data.postgres.notes.map((n) => (
                <li key={n.id} className="flex justify-between border-t border-neutral-200 dark:border-neutral-800 pt-1">
                  <span>#{n.id}: {n.note}</span>
                  <span className="opacity-50 font-mono">{new Date(n.created_at).toLocaleTimeString()}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
