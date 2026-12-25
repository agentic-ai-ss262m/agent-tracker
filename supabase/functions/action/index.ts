// action: the buttons in the tracker app.
//   approve      -> comments "/approve" on the issue (the orchestrator starts coding)
//   revise       -> comments "/revise <feedback>" (new plan)
//   code         -> comments "/code" (skip the plan)
//   send_back    -> comments "/revise Feedback on the PR: ..." (new plan, then recode on the same PR)
//   merge        -> squash-merges the task's PR
//   render_catalog -> lists projects and presets from render-farm/projects.yaml
//   render       -> asks the render-farm repo to run a preset on your PC
// Auth: a signed-in Supabase user whose email is in allowed_users.
import { createClient } from "npm:@supabase/supabase-js@2";
import { parse as parseYaml } from "npm:yaml@2";
import { catalogFrom, NAME_RE, prNumber, PROJECT_RE, REF_RE } from "../_shared/logic.ts";
import { cors, env, github, json } from "../_shared/http.ts";

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

type Body = {
  action?: string;
  project?: string;
  issue?: number;
  feedback?: string;
  preset?: string;
  ref?: string;
};

async function renderCatalog(token: string, renderRepo: string) {
  const file = await github(token, "GET", `/repos/${renderRepo}/contents/projects.yaml?ref=main`) as { content?: string };
  if (!file?.content) throw new Error("projects.yaml not found in the render-farm repo");
  const text = new TextDecoder().decode(Uint8Array.from(atob(file.content.replace(/\n/g, "")), (c) => c.charCodeAt(0)));
  return catalogFrom(parseYaml(text));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  // --- who is asking?
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await db.auth.getUser(jwt);
  const email = auth?.user?.email?.toLowerCase();
  if (!email) return json({ error: "Not signed in" }, 401);
  const { data: allowed } = await db.from("allowed_users").select("email").eq("email", email).maybeSingle();
  if (!allowed) return json({ error: "This account is not allowed to use the tracker" }, 403);

  let body: Body;
  try { body = await req.json(); } catch { return json({ error: "Bad JSON" }, 400); }
  const action = body.action ?? "";
  const project = body.project ?? "";
  const issue = Number(body.issue ?? 0);
  const feedback = (body.feedback ?? "").trim().slice(0, 4000);

  const log = (ok: boolean, error?: string) =>
    db.from("actions_log").insert({
      user_email: email, action, project: project || null, issue: issue || null,
      payload: { feedback: feedback || undefined, preset: body.preset, ref: body.ref }, ok, error: error ?? null,
    });

  try {
    // Render settings are optional: the tracker works without a render farm.
    const renderSettings = () => {
      const repo = Deno.env.get("RENDER_REPO");             // e.g. you/render-farm
      const token = Deno.env.get("RENDER_DISPATCH_TOKEN");  // Actions: read/write on render-farm only
      if (!repo || !token) throw new Error("Renders aren't set up yet (RENDER_REPO and RENDER_DISPATCH_TOKEN secrets).");
      return { renderRepo: repo, renderToken: token };
    };

    if (action === "render_catalog") {
      const { renderRepo, renderToken } = renderSettings();
      return json({ ok: true, catalog: await renderCatalog(renderToken, renderRepo) });
    }

    if (!PROJECT_RE.test(project)) throw new Error("Bad project");

    if (action === "render") {
      const { renderRepo, renderToken } = renderSettings();
      const preset = body.preset ?? "";
      const ref = (body.ref ?? "main").trim() || "main";
      if (!NAME_RE.test(preset)) throw new Error("Bad preset name");
      if (!REF_RE.test(ref) || ref.includes("..")) throw new Error("Bad git ref");
      const catalog = await renderCatalog(renderToken, renderRepo);
      if (!catalog[project]?.presets[preset]) throw new Error(`${project} has no preset "${preset}" in projects.yaml`);

      const ins = await db.from("renders")
        .insert({ project, preset, ref, status: "queued", requested_by: email })
        .select("id").single();
      if (ins.error) throw new Error(ins.error.message);
      try {
        await github(renderToken, "POST", `/repos/${renderRepo}/actions/workflows/render.yml/dispatches`, {
          ref: "main",
          inputs: { project, preset, ref, render_id: String(ins.data.id) },
        });
      } catch (err) {
        await db.from("renders").update({ status: "failed", message: String((err as Error).message) }).eq("id", ins.data.id);
        throw err;
      }
      await log(true);
      return json({ ok: true, render_id: ins.data.id });
    }

    // Everything else acts on a task the tracker already knows about.
    if (!Number.isInteger(issue) || issue <= 0) throw new Error("Bad issue");
    const { data: task } = await db.from("tasks").select("id, pr_url, status").eq("project", project).eq("issue", issue).maybeSingle();
    if (!task) throw new Error("Unknown task");

    const ghToken = env("GITHUB_TOKEN");
    const comment = (text: string) =>
      github(ghToken, "POST", `/repos/${project}/issues/${issue}/comments`, { body: text });

    if (action === "approve") {
      await comment("/approve");
    } else if (action === "code") {
      await comment("/code");
    } else if (action === "revise") {
      if (!feedback) throw new Error("Write what should change");
      await comment(`/revise ${feedback}`);
    } else if (action === "send_back") {
      if (!feedback) throw new Error("Write what should change");
      await comment(`/revise Feedback on the pull request:\n${feedback}`);
    } else if (action === "merge") {
      const n = task.pr_url ? prNumber(task.pr_url) : null;
      if (!n) throw new Error("This task has no pull request");
      await github(ghToken, "PUT", `/repos/${project}/pulls/${n}/merge`, { merge_method: "squash" });
      await db.from("tasks").update({ status: "merged", updated_at: new Date().toISOString() }).eq("id", task.id);
    } else {
      throw new Error(`Unknown action "${action}"`);
    }
    await log(true);
    return json({ ok: true });
  } catch (err) {
    const msg = String((err as Error).message ?? err);
    await log(false, msg);
    return json({ error: msg }, 400);
  }
});
