import { useState, type ReactNode } from "react";

const paths: Record<string, string> = {
  overview: "M3 12h4l3 8 4-16 3 8h4",
  inbox: "M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z",
  render: "M4 6h16v12H4zM10 9l5 3-5 3z",
  check: "M5 12l5 5 9-10",
  x: "M7 7l10 10M17 7L7 17",
  back: "M15 6l-6 6 6 6",
  next: "M9 6l6 6-6 6",
  ext: "M14 4h6v6M20 4l-9 9M18 14v5H5V6h5",
  out: "M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10",
  dot: "M12 12h.01",
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths | string; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d={paths[name] ?? paths.dot} />
    </svg>
  );
}

export function Chip({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`chip chip-${tone}`}>{children}</span>;
}

export function Button({ kind = "secondary", busy, children, ...rest }:
  { kind?: "primary" | "secondary" | "danger"; busy?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={`btn btn-${kind}`} disabled={busy || rest.disabled} {...rest}>
      {busy ? "Working…" : children}
    </button>
  );
}

/** A button that opens a text box for feedback, then sends it. */
export function FeedbackButton({ label, placeholder, submitLabel, onSubmit }:
  { label: string; placeholder: string; submitLabel: string; onSubmit: (text: string) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!open) return <Button onClick={() => setOpen(true)}>{label}</Button>;
  return (
    <div className="feedback">
      <label className="sr-only" htmlFor="fb">{label}</label>
      <textarea id="fb" value={text} placeholder={placeholder} rows={4}
        onChange={(e) => { setText(e.target.value); setErr(""); }} autoFocus />
      {err && <p className="error">{err}</p>}
      <div className="row">
        <Button kind="primary" busy={busy} onClick={async () => {
          if (!text.trim()) { setErr("Write what should change first."); return; }
          setBusy(true);
          try { await onSubmit(text.trim()); setOpen(false); setText(""); }
          catch (e) { setErr((e as Error).message); }
          finally { setBusy(false); }
        }}>{submitLabel}</Button>
        <Button onClick={() => { setOpen(false); setErr(""); }}>Cancel</Button>
      </div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}
