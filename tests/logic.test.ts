import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogFrom, effects, prNumber, renderEffects, safeEqual, validateEvent } from "../supabase/functions/_shared/logic.ts";

const base = { id: "e1", run_id: "r1", project: "me/repo", issue: 4 };

test("validateEvent rejects bad input", () => {
  assert.throws(() => validateEvent(null));
  assert.throws(() => validateEvent({ ...base, step: "x" }));
  assert.throws(() => validateEvent({ ...base, project: "../etc", step: "run", status: "started" }));
  assert.equal(validateEvent({ ...base, step: "run", status: "started" }).issue, 4);
});

test("plan run lifecycle", () => {
  let x = effects(validateEvent({ ...base, step: "run", status: "started", data: { kind: "plan", title: "Add slugify" } }));
  assert.equal(x.task.status, "planning"); assert.equal(x.task.title, "Add slugify"); assert.equal(x.run.kind, "plan");
  x = effects(validateEvent({ ...base, step: "run", status: "needs_review", data: { cost_usd: 0.2 } }));
  assert.equal(x.task.status, "plan_ready"); assert.equal(x.run.cost_usd, 0.2); assert.ok(x.run.finished);
  x = effects(validateEvent({ ...base, step: "plan", status: "info", message: "Plan approved" }));
  assert.equal(x.task.status, "approved");
});

test("code run lifecycle", () => {
  let x = effects(validateEvent({ ...base, step: "run", status: "started", data: { kind: "code" } }));
  assert.equal(x.task.status, "coding");
  x = effects(validateEvent({ ...base, step: "run", status: "needs_review",
    data: { pr_url: "https://github.com/me/repo/pull/9", review: "approve", attempts: 2, cost_usd: 1.5 } }));
  assert.equal(x.task.status, "pr_review"); assert.equal(x.task.review, "approve"); assert.equal(x.task.attempts, 2);
  x = effects(validateEvent({ ...base, step: "run", status: "failed", data: { cost_usd: 3 } }));
  assert.equal(x.task.status, "failed");
  x = effects(validateEvent({ ...base, step: "test", status: "failed" }));
  assert.equal(x.task.status, undefined);
});

test("render events", () => {
  const r = renderEffects(validateEvent({ ...base, issue: 0, step: "render", status: "started", data: { render_id: 3 } }));
  assert.deepEqual([r?.id, r?.status], [3, "running"]);
  assert.equal(renderEffects(validateEvent({ ...base, step: "render", status: "x", data: {} })), null);
});

test("helpers", () => {
  assert.equal(prNumber("https://github.com/me/repo/pull/57"), 57);
  assert.equal(prNumber("https://github.com/me/repo/issues/57"), null);
  assert.ok(safeEqual("abc", "abc")); assert.ok(!safeEqual("abc", "abd")); assert.ok(!safeEqual("", ""));
  const c = catalogFrom({ projects: { "me/reels": { presets: { "shorts-1080p": { description: "d" }, "bad name!": {} } }, "nope": {} } });
  assert.deepEqual(Object.keys(c), ["me/reels"]); assert.deepEqual(Object.keys(c["me/reels"].presets), ["shorts-1080p"]);
});
