import { useMemo, useState } from "react";
import { useRunsSince, useTasks } from "../hooks";
import { act, ago, money, needsYou, repoName, STATUS, type Task } from "../lib";
import { Button, Chip, Empty } from "../ui";

const startOfMonth = () => { const d = new Date(); d.setDate(1); d.setHours(0, 0, 0, 0); return d.toISOString(); };

export function Overview({ project }: { project?: string }) {
  const [tasks, loading] = useTasks();
  const [runs] = useRunsSince(useMemo(startOfMonth, []));
  const [filter, setFilter] = useState<"all" | "active" | "failed">("all");

  const mine = project ? tasks.filter((t) => t.project === project) : tasks;
  const waiting = mine.filter(needsYou);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const runsToday = runs.filter((r) => new Date(r.started_at) >= today);
  const finishedCode = runs.filter((r) => r.kind === "code" && r.status === "needs_review");
  const firstTry = finishedCode.length ? Math.round(100 * finishedCode.filter((r) => r.attempts <= 1).length / finishedCode.length) : null;
  const spend = runs.reduce((s, r) => s + Number(r.cost_usd ?? 0), 0);

  const shown = mine.filter((t) =>
    filter === "all" ? true : filter === "failed" ? t.status === "failed" : !["merged", "failed"].includes(t.status));

  return (
    <>
      <header className="page-head">
        <div>
          <div className="muted small">{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</div>
          <h1>{project ? repoName(project) : "Overview"}</h1>
        </div>
      </header>

      <section className="stats" aria-label="Summary">
        <div className="card stat"><div className="muted small">Runs today</div><div className="big">{runsToday.length}</div>
          <div className="small">{runsToday.filter((r) => r.status === "running").length} running now</div></div>
        <div className="card stat"><div className="muted small">Waiting for you</div><div className="big amber">{waiting.length}</div>
          <div className="small">{plural(waiting.filter((t) => t.status === "plan_ready").length, "plan")} · {plural(waiting.filter((t) => t.status === "pr_review").length, "PR")}</div></div>
        <div className="card stat"><div className="muted small">First-try success</div><div className="big">{firstTry === null ? "–" : `${firstTry}%`}</div>
          <div className="small">Tests green on try 1, this month</div></div>
        <div className="card stat"><div className="muted small">Agent cost this month</div><div className="big">{money(spend)}</div>
          <div className="small">Estimate (subscription)</div></div>
      </section>

      <section aria-labelledby="needs">
        <h2 id="needs">Needs your decision</h2>
        {waiting.length === 0
          ? <Empty>{loading ? "Loading…" : "Nothing waiting. Label an issue “agent” on GitHub to start one."}</Empty>
          : <div className="cards">{waiting.map((t) => <DecisionCard key={t.id} task={t} />)}</div>}
      </section>

      <section aria-labelledby="recent">
        <div className="section-head">
          <h2 id="recent">Recent tasks</h2>
          <div className="pills" role="group" aria-label="Filter">
            {(["all", "active", "failed"] as const).map((f) => (
              <button key={f} type="button" className={`pill ${filter === f ? "on" : ""}`} aria-pressed={filter === f}
                onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>
            ))}
          </div>
        </div>
        {shown.length === 0 ? <Empty>{loading ? "Loading…" : "No tasks yet."}</Empty> : (
          <div className="card table-wrap">
            <table className="t">
              <thead><tr>
                <th scope="col" style={{ width: "38%" }}>Task</th>
                <th scope="col" style={{ width: "18%" }}>Project</th>
                <th scope="col" style={{ width: "16%" }}>Status</th>
                <th scope="col" style={{ width: "14%" }} className="num">Cost</th>
                <th scope="col" style={{ width: "14%" }} className="num">Updated</th>
              </tr></thead>
              <tbody>
                {shown.map((t) => (
                  <tr key={t.id}>
                    <th scope="row"><a className="rowlink" href={taskHref(t)}>{t.title}<span className="mono muted">#{t.issue}</span></a></th>
                    <td>{repoName(t.project)}</td>
                    <td><Chip tone={STATUS[t.status]?.tone ?? "gray"}>{STATUS[t.status]?.label ?? t.status}</Chip></td>
                    <td className="num mono">{money(t.cost_usd)}</td>
                    <td className="num muted">{ago(t.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const taskHref = (t: Pick<Task, "project" | "issue">) =>
  `#/task/${t.project.split("/").map(encodeURIComponent).join("/")}/${t.issue}`;

function DecisionCard({ task }: { task: Task }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const isPlan = task.status === "plan_ready";
  const go = async () => {
    if (!isPlan && !window.confirm(`Merge the pull request for “${task.title}”?`)) return;
    setBusy(true); setErr("");
    try { await act({ action: isPlan ? "approve" : "merge", project: task.project, issue: task.issue }); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  };
  return (
    <div className="card decision">
      <div className="row between">
        <Chip tone={STATUS[task.status].tone}>{STATUS[task.status].label}</Chip>
        <span className="mono muted small">{repoName(task.project)} #{task.issue}</span>
      </div>
      <div className="title">{task.title}</div>
      <div className="small">
        {isPlan ? (task.last_message ?? "Plan ready").replace(/^#+\s*\w+\s*$/m, "").replace(/#+\s*/g, "").trim().slice(0, 140)
          : `${task.review === "approve" ? "Reviewer approved" : task.review === "request_changes" ? "Reviewer has concerns" : "Tests passed"} · ${task.attempts} tr${task.attempts === 1 ? "y" : "ies"} · ${money(task.cost_usd)}`}
      </div>
      {err && <p className="error">{err}</p>}
      <div className="row">
        <Button kind="primary" busy={busy} onClick={go}>{isPlan ? "Approve plan" : "Approve & merge"}</Button>
        <a className="btn btn-secondary" href={taskHref(task)}>Details</a>
      </div>
    </div>
  );
}
