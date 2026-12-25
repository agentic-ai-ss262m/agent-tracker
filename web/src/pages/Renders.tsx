import { useEffect, useState } from "react";
import { useRenders } from "../hooks";
import { act, ago, duration, RENDER_STATUS, repoName, type Catalog } from "../lib";
import { Button, Chip, Empty, Icon } from "../ui";

export function Renders() {
  const [renders, loading] = useRenders();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catErr, setCatErr] = useState("");
  const [project, setProject] = useState("");
  const [preset, setPreset] = useState("");
  const [ref, setRef] = useState("main");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    act<{ catalog: Catalog }>({ action: "render_catalog" })
      .then((r) => {
        setCatalog(r.catalog);
        const first = Object.keys(r.catalog)[0] ?? "";
        setProject(first);
        setPreset(Object.keys(r.catalog[first]?.presets ?? {})[0] ?? "");
      })
      .catch((e) => setCatErr((e as Error).message));
  }, []);

  const presets = catalog?.[project]?.presets ?? {};
  const submit = async () => {
    setErr(""); setMsg("");
    if (!project || !preset) { setErr("Pick a project and a preset."); return; }
    if (!/^[A-Za-z0-9._/-]{1,100}$/.test(ref) || ref.includes("..")) { setErr("Branch or tag can only use letters, numbers, . _ / -"); return; }
    setBusy(true);
    try {
      await act({ action: "render", project, preset, ref });
      setMsg("Sent to your PC. It starts as soon as the PC is on and free.");
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <>
      <header className="page-head"><h1>Renders</h1></header>

      <section className="card pad" aria-labelledby="new-h">
        <h2 id="new-h" className="small-h">Render on my PC</h2>
        {catErr ? <p className="error">Couldn’t load presets: {catErr}</p> : !catalog ? <p className="muted">Loading presets…</p> :
          Object.keys(catalog).length === 0 ? <p className="muted">No projects in render-farm/projects.yaml yet.</p> : (
          <div className="form">
            <label>Project
              <select value={project} onChange={(e) => { setProject(e.target.value); setPreset(Object.keys(catalog[e.target.value]?.presets ?? {})[0] ?? ""); }}>
                {Object.keys(catalog).map((p) => <option key={p} value={p}>{repoName(p)}</option>)}
              </select>
            </label>
            <label>Preset
              <select value={preset} onChange={(e) => setPreset(e.target.value)}>
                {Object.entries(presets).map(([name, p]) => <option key={name} value={name}>{name}{p.description ? ` — ${p.description}` : ""}</option>)}
              </select>
            </label>
            <label>Branch or tag
              <input value={ref} onChange={(e) => { setRef(e.target.value.trim()); setErr(""); }} />
              <span className="muted small">Only branches allowed in projects.yaml (normally main) will run.</span>
            </label>
            {err && <p className="error" role="alert">{err}</p>}
            {msg && <p className="ok" role="status">{msg}</p>}
            <div><Button kind="primary" busy={busy} onClick={submit}>Render</Button></div>
          </div>
        )}
      </section>

      <section aria-labelledby="list-h">
        <h2 id="list-h">History</h2>
        {renders.length === 0 ? <Empty>{loading ? "Loading…" : "No renders yet."}</Empty> : (
          <div className="list">
            {renders.map((r) => (
              <div className="card pad render" key={r.id}>
                <div className="row between">
                  <b>{repoName(r.project)} · {r.preset}</b>
                  <Chip tone={RENDER_STATUS[r.status].tone}>{RENDER_STATUS[r.status].label}</Chip>
                </div>
                <div className="small muted">
                  {r.ref} · asked {ago(r.requested_at)}{r.started_at ? ` · ${duration(r.started_at, r.finished_at)}` : ""}
                </div>
                {r.message && !(r.status === "succeeded" && r.output) && <div className="small">{r.message}</div>}
                {r.output && r.status === "succeeded" && <div className="small">Saved to <span className="mono">{r.output}</span></div>}
                {r.gh_run_url && <a className="small" href={r.gh_run_url} target="_blank" rel="noreferrer">Log <Icon name="ext" size={14} /></a>}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
