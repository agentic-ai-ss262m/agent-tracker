import { createClient } from "@supabase/supabase-js";
import { FunctionsHttpError } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
export const configured = Boolean(url && key);
export const supabase = createClient(url ?? "http://localhost", key ?? "missing", {
  auth: { persistSession: true, autoRefreshToken: true },
});

// ---------------------------------------------------------------- types

export type TaskStatus = "planning" | "plan_ready" | "approved" | "coding" | "pr_review" | "merged" | "failed";

export type Task = {
  id: number;
  project: string;
  issue: number;
  title: string;
  status: TaskStatus;
  pr_url: string | null;
  review: string | null;
  attempts: number;
  cost_usd: number;
  last_step: string | null;
  last_message: string | null;
  created_at: string;
  updated_at: string;
};

export type Run = {
  id: string;
  task_id: number;
  kind: "plan" | "code";
  status: string;
  cost_usd: number;
  attempts: number;
  started_at: string;
  finished_at: string | null;
};

export type EventRow = {
  id: string;
  run_id: string;
  task_id: number;
  step: string;
  status: string;
  message: string;
  data: Record<string, unknown>;
  ts: string;
};

export type Render = {
  id: number;
  project: string;
  preset: string;
  ref: string;
  status: "queued" | "running" | "succeeded" | "failed";
  message: string;
  output: string | null;
  gh_run_url: string | null;
  requested_at: string;
  started_at: string | null;
  finished_at: string | null;
};

export type Catalog = Record<string, { presets: Record<string, { description?: string }> }>;

// ---------------------------------------------------------------- display helpers

export const STATUS: Record<TaskStatus, { label: string; tone: string }> = {
  planning: { label: "Planning", tone: "blue" },
  plan_ready: { label: "Approve plan", tone: "indigo" },
  approved: { label: "Approved", tone: "indigo" },
  coding: { label: "Coding", tone: "blue" },
  pr_review: { label: "Review PR", tone: "amber" },
  merged: { label: "Merged", tone: "green" },
  failed: { label: "Failed", tone: "red" },
};

export const RENDER_STATUS: Record<Render["status"], { label: string; tone: string }> = {
  queued: { label: "Waiting for PC", tone: "gray" },
  running: { label: "Rendering", tone: "blue" },
  succeeded: { label: "Done", tone: "green" },
  failed: { label: "Failed", tone: "red" },
};

export const needsYou = (t: Task) => t.status === "plan_ready" || t.status === "pr_review";

export function ago(iso: string | null | undefined): string {
  if (!iso) return "";
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "yesterday";
  return new Date(iso).toLocaleDateString();
}

export function duration(from: string | null, to: string | null): string {
  if (!from) return "–";
  const ms = (to ? new Date(to).getTime() : Date.now()) - new Date(from).getTime();
  const m = Math.round(ms / 60000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const money = (n: number | null | undefined) => `$${Number(n ?? 0).toFixed(2)}`;
export const repoName = (p: string) => p.split("/")[1] ?? p;
export const issueUrl = (t: Pick<Task, "project" | "issue">) => `https://github.com/${t.project}/issues/${t.issue}`;
export const prNum = (u: string | null) => (u ? /\/pull\/(\d+)/.exec(u)?.[1] ?? null : null);

// ---------------------------------------------------------------- actions (Edge Function)

export type ActionBody =
  | { action: "approve" | "code" | "merge"; project: string; issue: number }
  | { action: "revise" | "send_back"; project: string; issue: number; feedback: string }
  | { action: "render"; project: string; preset: string; ref: string }
  | { action: "render_catalog" };

export async function act<T = { ok: true }>(body: ActionBody): Promise<T> {
  const { data, error } = await supabase.functions.invoke("action", { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const detail = await error.context.json().catch(() => null);
      throw new Error(detail?.error ?? error.message);
    }
    throw new Error(error.message);
  }
  return data as T;
}
