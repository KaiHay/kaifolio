import { NextRequest, NextResponse } from "next/server";
import net from "node:net";
import os from "node:os";
import { Pool } from "pg";

export const dynamic = "force-dynamic";

function detectSubnetHosts() {
  let webIp = "127.0.0.1";
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const addr of addrs || []) {
      if (addr.family === "IPv4" && !addr.internal && addr.address.startsWith("248.")) {
        webIp = addr.address;
        break;
      }
    }
  }
  const prefix = webIp.split(".").slice(0, 3).join(".");
  return {
    webIp,
    pgHost: process.env.POSTGRES_HOST || (webIp.startsWith("248.") ? `${prefix}.2` : "127.0.0.1"),
    redisHost: process.env.REDIS_HOST || (webIp.startsWith("248.") ? `${prefix}.3` : "127.0.0.1"),
  };
}

function redisCommand(host: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port: 6379 });
    socket.setTimeout(3000);
    const payload =
      `*${args.length}\r\n` +
      args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join("");
    let raw = "";
    socket.on("connect", () => socket.write(payload));
    socket.on("data", (chunk) => {
      raw += chunk.toString("utf8");
      if (raw.includes("\r\n")) {
        const lines = raw.split("\r\n");
        const first = lines[0] || "";
        if (first.startsWith("+") || first.startsWith(":")) {
          socket.end();
          resolve(first.slice(1));
        } else if (first.startsWith("$-1")) {
          socket.end();
          resolve("");
        } else if (first.startsWith("$") && lines.length >= 3) {
          socket.end();
          resolve(lines[1] || "");
        } else if (first.startsWith("-")) {
          socket.end();
          reject(new Error(first.slice(1)));
        }
      }
    });
    socket.on("timeout", () => {
      socket.destroy();
      reject(new Error("Redis timeout"));
    });
    socket.on("error", (err) => reject(err));
  });
}

async function queryStack(newNote?: string) {
  const { webIp, pgHost, redisHost } = detectSubnetHosts();

  let redisStatus: { ok: boolean; host: string; env?: string; hits?: number; error?: string } = {
    ok: false,
    host: redisHost,
  };
  try {
    const hits = Number(await redisCommand(redisHost, ["INCR", "vers:hits"]));
    const env = (await redisCommand(redisHost, ["GET", "vers:env"])) || "unset";
    if (newNote) {
      await redisCommand(redisHost, ["SET", "vers:last_note", newNote]);
    }
    redisStatus = { ok: true, host: redisHost, env, hits };
  } catch (err) {
    redisStatus = {
      ok: false,
      host: redisHost,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  let pgStatus: {
    ok: boolean;
    host: string;
    serverAddr?: string;
    notes?: Array<{ id: number; note: string; created_at: string }>;
    error?: string;
  } = { ok: false, host: pgHost };

  const pool = new Pool({
    host: pgHost,
    port: 5432,
    user: process.env.POSTGRES_USER || "demo",
    password: process.env.POSTGRES_PASSWORD || "demo-password",
    database: process.env.POSTGRES_DB || "demo",
    connectionTimeoutMillis: 3000,
  });

  try {
    await pool.query(
      "CREATE TABLE IF NOT EXISTS preview_notes (id SERIAL PRIMARY KEY, note TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())",
    );
    if (newNote) {
      await pool.query("INSERT INTO preview_notes (note) VALUES ($1)", [newNote]);
    }
    const addrRes = await pool.query("SELECT host(inet_server_addr()) AS addr");
    const notesRes = await pool.query(
      "SELECT id, note, created_at FROM preview_notes ORDER BY id DESC LIMIT 10",
    );
    pgStatus = {
      ok: true,
      host: pgHost,
      serverAddr: addrRes.rows[0]?.addr || pgHost,
      notes: notesRes.rows,
    };
  } catch (err) {
    pgStatus = {
      ok: false,
      host: pgHost,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await pool.end().catch(() => {});
  }

  return {
    webIp,
    branch: process.env.VERS_GIT_BRANCH || "main",
    sha: (process.env.VERS_GIT_SHA || "").slice(0, 7) || "local",
    prNumber: process.env.VERS_PR_NUMBER || null,
    postgres: pgStatus,
    redis: redisStatus,
  };
}

export async function GET() {
  const data = await queryStack();
  return NextResponse.json(data);
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { note?: string };
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
  if (!note) {
    return NextResponse.json({ error: "Note cannot be empty" }, { status: 400 });
  }
  const data = await queryStack(note);
  return NextResponse.json(data);
}
