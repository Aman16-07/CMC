import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { PremiseStatus, ThesisVerdict } from "./evaluator";
import type { Premise, Thesis } from "./premise";
import type { MetricUnit } from "./catalog";

/**
 * Persistence for saved theses and tripwire snapshots.
 * Postgres (Neon serverless driver) when DATABASE_URL is set; otherwise a local JSON file
 * (.data/store.json) so monitoring can be developed and demoed without a database.
 */

export interface SavedThesis {
  id: string;
  createdAt: string;
  asset: string;
  text: string;
  premises: Premise[];
  telegramChatId: string | null;
  lastVerdict: ThesisVerdict | null;
  lastCheckedAt: string | null;
}

export interface SnapshotPremise {
  id: string;
  label: string;
  description: string;
  status: PremiseStatus;
  value: number | null;
  threshold: number;
  comparator: ">" | "<";
  unit: MetricUnit;
  /** Primary source of the number (first evidence item). */
  source: { endpoint: string; field: string; dataTimestamp: string } | null;
  error?: string;
}

export interface Snapshot {
  id: number;
  thesisId: string;
  takenAt: string;
  verdict: ThesisVerdict;
  premises: SnapshotPremise[];
  /** Explain-why text attached when the state changed. */
  summary: string | null;
  alerted: boolean;
}

export interface Store {
  kind: "postgres" | "file";
  createThesis(t: Thesis): Promise<SavedThesis>;
  getThesis(id: string): Promise<SavedThesis | null>;
  listTheses(): Promise<SavedThesis[]>;
  setTelegramChat(id: string, chatId: string | null): Promise<void>;
  addSnapshot(s: Omit<Snapshot, "id">): Promise<Snapshot>;
  latestSnapshot(thesisId: string): Promise<Snapshot | null>;
  listSnapshots(thesisId: string, limit?: number): Promise<Snapshot[]>;
}

export function newId(): string {
  return randomBytes(9).toString("base64url");
}

// ---------------------------------------------------------------------------
// Postgres
// ---------------------------------------------------------------------------

async function pgStore(url: string): Promise<Store> {
  const { neon } = await import("@neondatabase/serverless");
  const sql = neon(url);
  let ready: Promise<unknown> | null = null;
  const ensure = () =>
    (ready ??= (async () => {
      await sql`CREATE TABLE IF NOT EXISTS theses (
        id TEXT PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        asset TEXT NOT NULL,
        text TEXT NOT NULL,
        premises JSONB NOT NULL,
        telegram_chat_id TEXT,
        last_verdict TEXT,
        last_checked_at TIMESTAMPTZ
      )`;
      await sql`CREATE TABLE IF NOT EXISTS snapshots (
        id BIGSERIAL PRIMARY KEY,
        thesis_id TEXT NOT NULL REFERENCES theses(id) ON DELETE CASCADE,
        taken_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        verdict TEXT NOT NULL,
        premises JSONB NOT NULL,
        summary TEXT,
        alerted BOOLEAN NOT NULL DEFAULT false
      )`;
      await sql`CREATE INDEX IF NOT EXISTS snapshots_thesis_time ON snapshots (thesis_id, taken_at DESC)`;
    })());

  type Row = Record<string, unknown>;
  const toThesis = (r: Row): SavedThesis => ({
    id: r.id as string,
    createdAt: new Date(r.created_at as string).toISOString(),
    asset: r.asset as string,
    text: r.text as string,
    premises: r.premises as Premise[],
    telegramChatId: (r.telegram_chat_id as string) ?? null,
    lastVerdict: (r.last_verdict as ThesisVerdict) ?? null,
    lastCheckedAt: r.last_checked_at ? new Date(r.last_checked_at as string).toISOString() : null,
  });
  const toSnap = (r: Row): Snapshot => ({
    id: Number(r.id),
    thesisId: r.thesis_id as string,
    takenAt: new Date(r.taken_at as string).toISOString(),
    verdict: r.verdict as ThesisVerdict,
    premises: r.premises as SnapshotPremise[],
    summary: (r.summary as string) ?? null,
    alerted: Boolean(r.alerted),
  });

  return {
    kind: "postgres",
    async createThesis(t) {
      await ensure();
      const id = newId();
      const rows = await sql`INSERT INTO theses (id, asset, text, premises) VALUES (${id}, ${t.asset}, ${t.text}, ${JSON.stringify(t.premises)}::jsonb) RETURNING *`;
      return toThesis(rows[0]);
    },
    async getThesis(id) {
      await ensure();
      const rows = await sql`SELECT * FROM theses WHERE id = ${id}`;
      return rows[0] ? toThesis(rows[0]) : null;
    },
    async listTheses() {
      await ensure();
      return (await sql`SELECT * FROM theses ORDER BY created_at`).map(toThesis);
    },
    async setTelegramChat(id, chatId) {
      await ensure();
      await sql`UPDATE theses SET telegram_chat_id = ${chatId} WHERE id = ${id}`;
    },
    async addSnapshot(s) {
      await ensure();
      const rows = await sql`INSERT INTO snapshots (thesis_id, taken_at, verdict, premises, summary, alerted)
        VALUES (${s.thesisId}, ${s.takenAt}, ${s.verdict}, ${JSON.stringify(s.premises)}::jsonb, ${s.summary}, ${s.alerted}) RETURNING *`;
      await sql`UPDATE theses SET last_verdict = ${s.verdict}, last_checked_at = ${s.takenAt} WHERE id = ${s.thesisId}`;
      return toSnap(rows[0]);
    },
    async latestSnapshot(thesisId) {
      await ensure();
      const rows = await sql`SELECT * FROM snapshots WHERE thesis_id = ${thesisId} ORDER BY taken_at DESC, id DESC LIMIT 1`;
      return rows[0] ? toSnap(rows[0]) : null;
    },
    async listSnapshots(thesisId, limit = 60) {
      await ensure();
      return (await sql`SELECT * FROM snapshots WHERE thesis_id = ${thesisId} ORDER BY taken_at DESC, id DESC LIMIT ${limit}`).map(toSnap);
    },
  };
}

// ---------------------------------------------------------------------------
// Local file store (dev / no database)
// ---------------------------------------------------------------------------

interface FileData {
  theses: SavedThesis[];
  snapshots: Snapshot[];
}

function fileStore(file: string): Store {
  const load = (): FileData => {
    try {
      return JSON.parse(readFileSync(file, "utf8")) as FileData;
    } catch {
      return { theses: [], snapshots: [] };
    }
  };
  const save = (d: FileData) => {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(d, null, 2));
  };
  return {
    kind: "file",
    async createThesis(t) {
      const d = load();
      const saved: SavedThesis = {
        id: newId(),
        createdAt: new Date().toISOString(),
        asset: t.asset,
        text: t.text,
        premises: t.premises,
        telegramChatId: null,
        lastVerdict: null,
        lastCheckedAt: null,
      };
      d.theses.push(saved);
      save(d);
      return saved;
    },
    async getThesis(id) {
      return load().theses.find((t) => t.id === id) ?? null;
    },
    async listTheses() {
      return load().theses;
    },
    async setTelegramChat(id, chatId) {
      const d = load();
      const t = d.theses.find((x) => x.id === id);
      if (t) t.telegramChatId = chatId;
      save(d);
    },
    async addSnapshot(s) {
      const d = load();
      const snap: Snapshot = { ...s, id: (d.snapshots.at(-1)?.id ?? 0) + 1 };
      d.snapshots.push(snap);
      const t = d.theses.find((x) => x.id === s.thesisId);
      if (t) {
        t.lastVerdict = s.verdict;
        t.lastCheckedAt = s.takenAt;
      }
      save(d);
      return snap;
    },
    async latestSnapshot(thesisId) {
      return load().snapshots.filter((s) => s.thesisId === thesisId).at(-1) ?? null;
    },
    async listSnapshots(thesisId, limit = 60) {
      return load()
        .snapshots.filter((s) => s.thesisId === thesisId)
        .reverse()
        .slice(0, limit);
    },
  };
}

let storePromise: Promise<Store> | null = null;

/** Monitoring is available with a database, or locally (file store) outside Vercel. */
export function monitoringAvailable(): boolean {
  return Boolean(process.env.DATABASE_URL) || !process.env.VERCEL;
}

export function getStore(): Promise<Store> {
  if (!storePromise) {
    const url = process.env.DATABASE_URL;
    storePromise = url ? pgStore(url) : Promise.resolve(fileStore(path.resolve(process.env.PREMISE_STORE_FILE ?? ".data/store.json")));
  }
  return storePromise;
}
