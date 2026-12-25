// Pure logic shared by the Edge Functions. No Deno or network APIs here, so it can be unit-tested.

export type OrchEvent = {
  id: string;
  run_id: string;
  project: string;
  issue: number;
  step: string;
  status: string;
  message?: string;
  data?: Record<string, unknown>;
  ts?: number;
};

export const PROJECT_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/(?!\.\.?$)[A-Za-z0-9_.-]{1,100}$/;
export const REF_RE = /^[A-Za-z0-9._\/-]{1,100}$/;
export const NAME_RE = /^[A-Za-z0-9_.-]{1,64}$/;

export function validateEvent(e: unknown): OrchEvent {
  if (!e || typeof e !== "object") throw new Error("Body must be a JSON object");
  const ev = e as Record<string, unknown>;
  for (const k of ["id", "run_id", "project", "step", "status"]) {
    if (typeof ev[k] !== "string" || !(ev[k] as string).length) throw new Error(`Missing field: ${k}`);
  }
  if (!PROJECT_RE.test(ev.project as string)) throw new Error("Bad project name");
  if ((ev.id as string).length > 64 || (ev.run_id as string).length > 64) throw new Error("Id too long");
  const issue = Number(ev.issue ?? 0);
  if (!Number.isInteger(issue) || issue < 0) throw new Error("Bad issue number");
  return {
    id: ev.id as string,
    run_id: ev.run_id as string,
    project: ev.project as string,
    issue,
    step: (ev.step as string).slice(0, 40),
    status: (ev.status as string).slice(0, 40),
    message: String(ev.message ?? "").slice(0, 4000),
    data: (ev.data && typeof ev.data === "object" ? ev.data : {}) as Record<string, unknown>,
    ts: typeof ev.ts === "number" ? ev.ts : Date.now() / 1000,
  };
}

export type TaskPatch = {
  status?: string;
  title?: string;
  pr_url?: string;
  review?: string | null;
  attempts?: number;
};

export type RunPatch = {
  kind?: string;
  status?: string;
  cost_usd?: number;
  attempts?: number;
  finished?: boolean;
};

/** How one orchestrator event changes its task and run. */
export function effects(e: OrchEvent): { task: TaskPatch; run: RunPatch } {
  const d = e.data ?? {};
  const task: TaskPatch = {};
  const run: RunPatch = {};
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

  if (typeof d.title === "string" && d.title) task.title = d.title.slice(0, 300);
  if (typeof d.attempts === "number") {
    task.attempts = d.attempts;
    run.attempts = d.attempts;
  }

  if (e.step === "run") {
    if (e.status === "started") {
      const kind = d.kind === "plan" ? "plan" : "code";
      run.kind = kind;
      run.status = "running";
      task.status = kind === "plan" ? "planning" : "coding";
    } else if (e.status === "needs_review") {
      run.status = "needs_review";
      run.finished = true;
      run.cost_usd = num(d.cost_usd);
      if (typeof d.pr_url === "string" && d.pr_url) {
        task.status = "pr_review";
        task.pr_url = d.pr_url;
        task.review = typeof d.review === "string" ? d.review : null;
      } else {
        task.status = "plan_ready";
      }
    } else if (e.status === "failed") {
      run.status = "failed";
      run.finished = true;
      run.cost_usd = num(d.cost_usd);
      task.status = "failed";
    }
  } else if (e.step === "plan" && e.status === "info" && /approved/i.test(e.message ?? "")) {
    task.status = "approved";
  } else if (e.step === "pull_request" && e.status === "succeeded" && typeof d.url === "string") {
    task.pr_url = d.url;
  }
  return { task, run };
}

/** Render events come from the render-farm workflow on your PC. */
export function renderEffects(e: OrchEvent): { id: number; status?: string; message: string; output?: string; gh_run_url?: string } | null {
  if (e.step !== "render") return null;
  const d = e.data ?? {};
  const id = Number(d.render_id);
  if (!Number.isInteger(id) || id <= 0) return null;
  const map: Record<string, string> = { started: "running", succeeded: "succeeded", failed: "failed" };
  return {
    id,
    status: map[e.status],
    message: e.message ?? "",
    output: typeof d.output === "string" ? d.output.slice(0, 500) : undefined,
    gh_run_url: typeof d.run_url === "string" ? d.run_url.slice(0, 300) : undefined,
  };
}

export function prNumber(prUrl: string): number | null {
  const m = /\/pull\/(\d+)(?:\/|$|\?|#)/.exec(prUrl);
  return m ? Number(m[1]) : null;
}

/** Constant-time string comparison for the webhook secret. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

export type RenderCatalog = Record<string, { presets: Record<string, { description?: string }> }>;

/** Reads the projects.yaml structure from the render-farm repo (already parsed). */
export function catalogFrom(parsed: unknown): RenderCatalog {
  const out: RenderCatalog = {};
  const projects = (parsed as { projects?: Record<string, { presets?: Record<string, { description?: string }> }> })?.projects;
  if (!projects || typeof projects !== "object") return out;
  for (const [pid, p] of Object.entries(projects)) {
    if (!PROJECT_RE.test(pid) || !p?.presets) continue;
    const presets: Record<string, { description?: string }> = {};
    for (const [name, preset] of Object.entries(p.presets)) {
      if (NAME_RE.test(name)) presets[name] = { description: preset?.description };
    }
    out[pid] = { presets };
  }
  return out;
}
