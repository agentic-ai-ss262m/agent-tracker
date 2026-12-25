// ingest: receives events from the orchestrator (GitHub Actions) and the render-farm workflow.
// Auth: the x-orchestrator-secret header must equal the TRACKER_WEBHOOK_SECRET secret.
// Deploy with:  supabase functions deploy ingest --no-verify-jwt
import { createClient } from "npm:@supabase/supabase-js@2";
import { effects, renderEffects, safeEqual, validateEvent } from "../_shared/logic.ts";
import { cors, env, json } from "../_shared/http.ts";

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!safeEqual(req.headers.get("x-orchestrator-secret") ?? "", env("TRACKER_WEBHOOK_SECRET"))) {
    return json({ error: "Bad secret" }, 401);
  }

  let e;
  try {
    e = validateEvent(await req.json());
  } catch (err) {
    return json({ error: String((err as Error).message) }, 400);
  }
  const ts = new Date((e.ts ?? Date.now() / 1000) * 1000).toISOString();

  // Render events update the renders table only.
  const r = renderEffects(e);
  if (r) {
    const patch: Record<string, unknown> = { message: r.message.slice(0, 1000) };
    if (r.status) patch.status = r.status;
    if (r.output) patch.output = r.output;
    if (r.gh_run_url) patch.gh_run_url = r.gh_run_url;
    if (r.status === "running") patch.started_at = ts;
    if (r.status === "succeeded" || r.status === "failed") patch.finished_at = ts;
    const { error } = await db.from("renders").update(patch).eq("id", r.id);
    return error ? json({ error: error.message }, 500) : json({ ok: true });
  }

  if (!e.issue) return json({ error: "Event has no issue" }, 400);

  // Project and task
  await db.from("projects").upsert({ id: e.project, last_activity: ts }, { onConflict: "id" });
  const { task: taskPatch, run: runPatch } = effects(e);

  let { data: task } = await db.from("tasks").select("id").eq("project", e.project).eq("issue", e.issue).maybeSingle();
  if (!task) {
    const ins = await db.from("tasks")
      .upsert({ project: e.project, issue: e.issue, title: taskPatch.title ?? `Issue #${e.issue}` },
              { onConflict: "project,issue" })
      .select("id").single();
    if (ins.error) return json({ error: ins.error.message }, 500);
    task = ins.data;
  }

  // Run
  const runRow: Record<string, unknown> = { id: e.run_id, task_id: task!.id };
  if (runPatch.kind) runRow.kind = runPatch.kind;
  if (runPatch.status) runRow.status = runPatch.status;
  if (runPatch.attempts !== undefined) runRow.attempts = runPatch.attempts;
  if (runPatch.cost_usd !== undefined) runRow.cost_usd = runPatch.cost_usd;
  if (runPatch.finished) runRow.finished_at = ts;
  if (runPatch.kind) runRow.started_at = ts;
  const runRes = await db.from("runs").upsert(runRow, { onConflict: "id" });
  if (runRes.error) return json({ error: runRes.error.message }, 500);

  // Event (id is unique, so a retried webhook is ignored)
  const evRes = await db.from("events").upsert({
    id: e.id, run_id: e.run_id, task_id: task!.id, project: e.project, issue: e.issue,
    step: e.step, status: e.status, message: e.message ?? "", data: e.data ?? {}, ts,
  }, { onConflict: "id", ignoreDuplicates: true });
  if (evRes.error) return json({ error: evRes.error.message }, 500);

  // Task: status, last step, and total cost across all its runs
  const t: Record<string, unknown> = { ...taskPatch, last_step: e.step, last_message: (e.message ?? "").slice(0, 500), updated_at: ts };
  if (runPatch.cost_usd !== undefined) {
    const { data: runs } = await db.from("runs").select("cost_usd").eq("task_id", task!.id);
    t.cost_usd = (runs ?? []).reduce((s, x) => s + Number(x.cost_usd ?? 0), 0);
  }
  const up = await db.from("tasks").update(t).eq("id", task!.id);
  return up.error ? json({ error: up.error.message }, 500) : json({ ok: true });
});
