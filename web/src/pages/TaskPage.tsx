import { useState } from "react";
import { useEvents, useTask } from "../hooks";
import { act, ago, duration, issueUrl, money, prNum, repoName, STATUS, type EventRow, type Task } from "../lib";
import { Button, Chip, Empty, FeedbackButton, Icon } from "../ui";

const STEP_LABEL: Record<string, string> = {
  run: "Run", plan: "Plan", branch: "Branch", setup: "Setup", code: "Code", test: "Tests",
  guardrails: "Guardrails", review: "Review", review_fix: "Review fix", pull_request: "Pull request",
};
const DONE_LABEL: Record<string, string> = {
  plan: "Plan written", branch: "Branch created", setup: "Setup done", code: "Code written", test: "Tests passed",
  guardrails: "Guardrails passed", pull_request: "Pull request opened",
};

/** Shows the planner's Markdown simply: headings bold, everything else as text. */
function PlanText({ text }: { text: string }) {
  return (
    <div className="plan">
      {text.split("\n").map((line, i) => /^#+\s/.test(line)
        ? <b key={i}>{line.replace(/^#+\s*/, "")}</b>
        : <span key={i}>{line || "\u00a0"}</span>)}
    </div>
  );
}

export function TaskPage({ project, issue }: { project: string; issue: number }) {
  const [task, loading] = useTask(project, issue);
  const [events] = useEvents(task?.id);

  if (!task) return <Empty>{loading ? "Loading…" : "Task not found."}</Empty>;
  const plan = [...events].reverse().find((e) => e.step === "plan" && e.status === "succeeded");
  const firstTs = events[0]?.ts ?? task.created_at;
  const visible = events.filter((e) => !(e.status === "started" && ["code", "test", "review", "setup"].includes(e.step)));

  return (
    <>
      <a className="back" href="#/"><Icon name="back" /> Overview</a>
      <header className="task-head">
        <Chip tone={STATUS[task.status]?.tone ?? "gray"}>{STATUS[task.status]?.label ?? task.status}</Chip>
        <h1>{task.title}</h1>
        <div className="row wrap small">
          <a href={issueUrl(task)} target="_blank" rel="noreferrer">{repoName(task.project)} #{task.issue} <Icon name="ext" size={14} /></a>
          {task.pr_url && <a href={task.pr_url} target="_blank" rel="noreferrer">PR #{prNum(task.pr_url)} <Icon name="ext" size={14} /></a>}
        </div>
      </header>

      <div className="card triple">
        <div><span className="muted small">Coding tries</span><b>{task.attempts}</b></div>
        <div><span className="muted small">Cost</span><b>{money(task.cost_usd)}</b></div>
        <div><span className="muted small">Time</span><b>{duration(firstTs, ["merged", "failed", "pr_review", "plan_ready"].includes(task.status) ? task.updated_at : null)}</b></div>
      </div>

      <Actions task={task} />

      {plan && (
        <section className="card pad" aria-labelledby="plan-h">
          <h2 id="plan-h" className="small-h">Latest plan</h2>
          <PlanText text={plan.message + (plan.message.length >= 500 ? "…" : "")} />
          <a className="small" href={issueUrl(task)} target="_blank" rel="noreferrer">Read the full plan on GitHub</a>
        </section>
      )}

      <section aria-labelledby="tl-h">
        <h2 id="tl-h">Timeline</h2>
        {visible.length === 0 ? <Empty>No events yet.</Empty> : (
          <ol className="timeline">{visible.map((e) => <TimelineItem key={e.id} e={e} />)}</ol>
        )}
      </section>
    </>
  );
}

function TimelineItem({ e }: { e: EventRow }) {
  const ok = e.status === "succeeded" || (e.step === "run" && e.status === "needs_review");
  const bad = e.status === "failed";
  const tone = bad ? "red" : ok ? "green" : e.status === "needs_review" ? "amber" : "gray";
  const attempt = typeof e.data?.attempt === "number" ? ` · try ${e.data.attempt}` : "";
  const verdict = e.data?.verdict;
  const label = e.step === "run"
    ? (e.status === "started" ? `${e.data?.kind === "plan" ? "Planning" : "Coding"} started` : e.status === "needs_review" ? "Waiting for you" : "Run failed")
    : e.step === "review" && ok
      ? (verdict === "approve" ? "Reviewer approved" : verdict === "request_changes" ? "Reviewer requested changes" : "Review done")
      : bad ? `${STEP_LABEL[e.step] ?? e.step} failed`
      : ok ? (DONE_LABEL[e.step] ?? `${STEP_LABEL[e.step] ?? e.step} done`)
      : e.message || (STEP_LABEL[e.step] ?? e.step);
  return (
    <li className="tl-item">
      <span className={`tl-dot tl-${tone}`}><Icon name={bad ? "x" : "check"} size={12} /></span>
      <div className="tl-body">
        <div className="row between"><b>{label}{attempt}</b><span className="muted small">{ago(e.ts)}</span></div>
        {e.message && e.step !== "plan" && !(e.status === "info") && <div className="small muted clamp">{e.message}</div>}
      </div>
    </li>
  );
}

function Actions({ task }: { task: Task }) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const base = { project: task.project, issue: task.issue };

  const run = async (name: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(name); setErr(""); setMsg("");
    try { await fn(); setMsg(done); } catch (e) { setErr((e as Error).message); } finally { setBusy(""); }
  };

  let body: JSX.Element | null = null;
  if (task.status === "plan_ready") {
    body = (
      <div className="row wrap">
        <Button kind="primary" busy={busy === "approve"} onClick={() => run("approve", () => act({ action: "approve", ...base }), "Approved. Coding starts in a moment.")}>Approve plan</Button>
        <FeedbackButton label="Revise plan" placeholder="What should the plan change?" submitLabel="Send to planner"
          onSubmit={async (feedback) => { await act({ action: "revise", ...base, feedback }); setMsg("Sent. A new plan is on its way."); }} />
        <Button busy={busy === "code"} onClick={() => run("code", () => act({ action: "code", ...base }), "Coding without a plan.")}>Skip plan</Button>
      </div>
    );
  } else if (task.status === "pr_review") {
    body = (
      <div className="row wrap">
        <Button kind="primary" busy={busy === "merge"} onClick={() => {
          if (window.confirm(`Merge PR #${prNum(task.pr_url)} into main?`)) run("merge", () => act({ action: "merge", ...base }), "Merged.");
        }}>Approve &amp; merge</Button>
        <FeedbackButton label="Send back" placeholder="What should change in the PR?" submitLabel="Send back"
          onSubmit={async (feedback) => { await act({ action: "send_back", ...base, feedback }); setMsg("Sent back. The planner will revise, then you approve again."); }} />
        {task.pr_url && <a className="btn btn-secondary" href={task.pr_url} target="_blank" rel="noreferrer">View changes</a>}
      </div>
    );
  } else if (task.status === "failed") {
    body = (
      <div className="row wrap">
        <FeedbackButton label="Try again with a new plan" placeholder="Anything the planner should know this time?" submitLabel="Re-plan"
          onSubmit={async (feedback) => { await act({ action: "revise", ...base, feedback }); setMsg("Re-planning."); }} />
        <Button busy={busy === "code"} onClick={() => run("code", () => act({ action: "code", ...base }), "Retrying without a plan.")}>Retry without plan</Button>
      </div>
    );
  }
  if (!body) return null;
  return (
    <section className="card pad actions" aria-label="Actions">
      {body}
      {msg && <p className="ok" role="status">{msg}</p>}
      {err && <p className="error" role="alert">{err}</p>}
    </section>
  );
}
