import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { useLoadError, useRoute, useTasks } from "./hooks";
import { configured, needsYou, repoName, supabase } from "./lib";
import { Overview } from "./pages/Overview";
import { Renders } from "./pages/Renders";
import { TaskPage } from "./pages/TaskPage";
import { Button, Icon } from "./ui";

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!configured) return <Setup />;
  if (session === undefined) return null;
  if (!session) return <Login />;
  return <Shell email={session.user.email ?? ""} />;
}

function Shell({ email }: { email: string }) {
  const route = useRoute();
  const [tasks] = useTasks();
  const loadError = useLoadError();
  const waiting = tasks.filter(needsYou).length;
  const projects = [...new Set(tasks.map((t) => t.project))].sort();

  useEffect(() => {
    document.title = waiting ? `(${waiting}) Agent tracker` : "Agent tracker";
  }, [waiting]);

  let page;
  if (route[0] === "task" && route.length >= 4) page = <TaskPage project={`${route[1]}/${route[2]}`} issue={Number(route[3])} />;
  else if (route[0] === "renders") page = <Renders />;
  else if (route[0] === "project" && route.length >= 3) page = <Overview project={`${route[1]}/${route[2]}`} />;
  else page = <Overview />;
  const at = route[0] === "renders" ? "renders" : "overview";

  return (
    <div className="shell">
      <nav className="side" aria-label="Main">
        <div className="brand"><span className="logo"><img src="/icon.svg" alt="" width={32} height={32} /></span>Agent tracker</div>
        <a className={`nav ${at === "overview" ? "on" : ""}`} href="#/"><Icon name="overview" />Overview
          {waiting > 0 && <span className="badge" aria-label={`${waiting} waiting`}>{waiting}</span>}</a>
        <a className={`nav ${at === "renders" ? "on" : ""}`} href="#/renders"><Icon name="render" />Renders</a>
        {projects.length > 0 && <div className="nav-label">Projects</div>}
        {projects.map((p) => (
          <a key={p} className="nav proj" href={`#/project/${p.split("/").map(encodeURIComponent).join("/")}`}>{repoName(p)}</a>
        ))}
        <div className="side-foot">
          <div className="muted small clamp">{email}</div>
          <button type="button" className="link small" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </nav>
      <main className="main">
        {loadError && (
          <div className="card pad alert" role="alert">
            <b>The tracker can’t read its data.</b>
            <div className="small">{loadError}</div>
            <div className="small muted">Usually: your email isn’t in allowed_users, the tables aren’t exposed in Supabase’s Data API settings, or 002_grants.sql hasn’t been run.</div>
          </div>
        )}
        {page}
      </main>
      <nav className="tabs" aria-label="Tabs">
        <a className={at === "overview" ? "on" : ""} href="#/"><Icon name="inbox" size={22} />Inbox{waiting > 0 && <span className="badge">{waiting}</span>}</a>
        <a className={at === "renders" ? "on" : ""} href="#/renders"><Icon name="render" size={22} />Renders</a>
        <button type="button" onClick={() => supabase.auth.signOut()}><Icon name="out" size={22} />Sign out</button>
      </nav>
    </div>
  );
}

function Login() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const send = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email)) { setErr("Enter your email address."); return; }
    setBusy(true); setErr("");
    const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin, shouldCreateUser: true } });
    setBusy(false);
    if (error) setErr(error.message); else setSent(true);
  };
  return (
    <div className="login">
      <div className="card pad login-card">
        <img src="/icon.svg" alt="" width={48} height={48} />
        <h1>Agent tracker</h1>
        {sent ? <p>Check your email for a sign-in link. Open it on this device.</p> : (
          <form onSubmit={(e) => { e.preventDefault(); send(); }} className="form">
            <label>Email<input type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} /></label>
            {err && <p className="error" role="alert">{err}</p>}
            <Button kind="primary" busy={busy} type="submit">Email me a sign-in link</Button>
          </form>
        )}
      </div>
    </div>
  );
}

function Setup() {
  return (
    <div className="login"><div className="card pad login-card">
      <h1>Almost there</h1>
      <p>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see <code>.env.example</code>), then rebuild.</p>
    </div></div>
  );
}
