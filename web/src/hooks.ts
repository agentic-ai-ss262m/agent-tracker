import { useCallback, useEffect, useRef, useState } from "react";
import { supabase, type EventRow, type Render, type Run, type Task } from "./lib";

/** Load rows from a table and reload whenever that table changes (Supabase Realtime). */
export const loadErrors: Record<string, string> = {};
const errorListeners = new Set<() => void>();
function reportError(table: string, msg: string | null) {
  if (msg) loadErrors[table] = msg; else delete loadErrors[table];
  errorListeners.forEach((f) => f());
}
/** The first database read error, if any, so the app can show it instead of an empty page. */
export function useLoadError(): string | null {
  const [, force] = useState(0);
  useEffect(() => {
    const f = () => force((n) => n + 1);
    errorListeners.add(f);
    return () => { errorListeners.delete(f); };
  }, []);
  const [table, msg] = Object.entries(loadErrors)[0] ?? [];
  return table ? `Couldn’t read “${table}”: ${msg}` : null;
}

function useLive<T>(table: string, load: () => Promise<T>, initial: T, filter?: string): [T, boolean, () => void] {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(() => {
    loadRef.current()
      .then((d) => { setData(d); setLoading(false); reportError(table, null); })
      .catch((e) => { setLoading(false); reportError(table, (e as { message?: string })?.message ?? String(e)); });
  }, [table]);

  useEffect(() => {
    reload();
    let timer: number | undefined;
    const channel = supabase
      .channel(`live-${table}-${filter ?? "all"}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "*", schema: "public", table, ...(filter ? { filter } : {}) }, () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(reload, 300); // bursts of events -> one reload
      })
      .subscribe();
    const onFocus = () => reload();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
      supabase.removeChannel(channel);
    };
  }, [table, filter, reload]);

  return [data, loading, reload];
}

export function useTasks() {
  return useLive<Task[]>("tasks", async () => {
    const { data, error } = await supabase.from("tasks").select("*").order("updated_at", { ascending: false }).limit(200);
    if (error) throw error;
    return (data ?? []) as Task[];
  }, []);
}

export function useRunsSince(iso: string) {
  return useLive<Run[]>("runs", async () => {
    const { data, error } = await supabase.from("runs").select("*").gte("started_at", iso).limit(2000);
    if (error) throw error;
    return (data ?? []) as Run[];
  }, []);
}

export function useTask(project: string, issue: number) {
  return useLive<Task | null>("tasks", async () => {
    const { data, error } = await supabase.from("tasks").select("*").eq("project", project).eq("issue", issue).maybeSingle();
    if (error) throw error;
    return (data as Task) ?? null;
  }, null);
}

export function useEvents(taskId: number | undefined) {
  return useLive<EventRow[]>("events", async () => {
    if (!taskId) return [];
    const { data, error } = await supabase.from("events").select("*").eq("task_id", taskId).order("ts", { ascending: true }).limit(500);
    if (error) throw error;
    return (data ?? []) as EventRow[];
  }, [], taskId ? `task_id=eq.${taskId}` : undefined);
}

export function useRenders() {
  return useLive<Render[]>("renders", async () => {
    const { data, error } = await supabase.from("renders").select("*").order("requested_at", { ascending: false }).limit(100);
    if (error) throw error;
    return (data ?? []) as Render[];
  }, []);
}

/** Tiny hash router: #/, #/task/<owner>/<repo>/<issue>, #/renders */
export function useRoute(): string[] {
  const parse = () => window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => { setRoute(parse()); window.scrollTo(0, 0); };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}
