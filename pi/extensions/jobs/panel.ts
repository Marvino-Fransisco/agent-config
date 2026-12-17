import type { Theme } from "@earendil-works/pi-coding-agent";
import { matchesKey, truncateToWidth, visibleWidth, type Component, type OverlayHandle, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { releaseFocusOnOutsideClick } from "../shared/panel.ts";
import { describeJob, type Job, type JobManager } from "./manager.ts";
import { createMatcher, highlight, type Matcher, type Range } from "./search.ts";

const border = (value: string) => `\x1b[38;2;90;175;255m${value}\x1b[39m`;
const canShow = (width: number, height: number) => width >= 80 && height >= 12;

type Target = { kind: "search" } | { kind: "header"; id: number } | { kind: "log"; id: number };
type LineHit = { text: string; ranges: Range[] };
type JobView = { job: Job; headerRanges: Range[]; hits?: LineHit[]; score: number };

function statusIcon(theme: Theme, job: Job) {
  if (job.status === "running") return theme.fg("warning", "●");
  if (job.status === "exited") return theme.fg("success", "✓");
  if (job.status === "stopped") return theme.fg("muted", "■");
  return theme.fg("error", "✗");
}

export function createJobsPanel(tui: TUI, theme: Theme, manager: JobManager, onOpen: () => void = () => {}) {
  let handle: OverlayHandle | undefined;
  let selected: number | undefined;
  let query = "";
  let editing = false;
  let matcher: Matcher | undefined;
  const expanded = new Set<number>();
  const seen = new Set<number>();
  const scrollBack = new Map<number, number>();
  const maxScroll = new Map<number, number>();
  const hitCache = new Map<number, { key: string; hits: LineHit[] }>();
  let targets: Target[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let unsubscribe: (() => void) | undefined;
  let releaseOutside: (() => void) | undefined;

  const mark = (value: string) => theme.bg("searchMatchBg", theme.fg("warning", value));

  function syncExpanded() {
    for (const job of manager.jobs) {
      if (seen.has(job.id)) continue;
      seen.add(job.id);
      if (job.status === "running") expanded.add(job.id);
    }
  }

  function lineHits(job: Job, active: Matcher): LineHit[] {
    const key = `${query}\u0000${job.revision}`;
    const cached = hitCache.get(job.id);
    if (cached?.key === key) return cached.hits;
    const hits: LineHit[] = [];
    for (const text of manager.tail(job, 2000)) {
      const found = active.match(text);
      if (found) hits.push({ text, ranges: found.ranges });
    }
    hitCache.set(job.id, { key, hits });
    return hits;
  }

  function views(): JobView[] {
    if (!matcher) return manager.jobs.map((job) => ({ job, headerRanges: [], score: 0 }));
    const active = matcher;
    const result: JobView[] = [];
    for (const job of manager.jobs) {
      const header = active.match(`${job.name} ${job.command}`, { loose: true });
      const hits = lineHits(job, active);
      if (!header && hits.length === 0) continue;
      const nameMatch = active.match(job.name, { loose: true });
      result.push({ job, headerRanges: nameMatch?.ranges ?? [], hits, score: (header?.score ?? 0) * 2 + Math.min(hits.length, 20) / 10 });
    }
    return result.sort((a, b) => b.score - a.score || a.job.id - b.job.id);
  }

  function currentId(list: JobView[]) {
    if (list.some((view) => view.job.id === selected)) return selected;
    return list.at(-1)?.job.id;
  }

  function select(delta: number) {
    const list = views();
    if (list.length === 0) return;
    const index = Math.max(0, list.findIndex((view) => view.job.id === currentId(list)));
    selected = list[Math.max(0, Math.min(list.length - 1, index + delta))].job.id;
  }

  function toggle(id: number | undefined, open?: boolean) {
    if (id === undefined) return;
    const next = open ?? !expanded.has(id);
    if (next) expanded.add(id);
    else expanded.delete(id);
  }

  function scroll(id: number | undefined, delta: number) {
    if (id === undefined) return;
    const value = Math.max(0, Math.min(maxScroll.get(id) ?? 0, (scrollBack.get(id) ?? 0) + delta));
    scrollBack.set(id, value);
  }

  function setQuery(next: string) {
    query = next;
    matcher = createMatcher(query);
    scrollBack.clear();
    if (matcher) for (const view of views()) if (view.hits?.length) expanded.add(view.job.id);
  }

  function header(view: JobView, isSelected: boolean, textWidth: number) {
    const { job } = view;
    const arrow = expanded.has(job.id) ? "▾" : "▸";
    const name = highlight(job.name, view.headerRanges, mark);
    const rest = describeJob(job).slice(`#${job.id} ${job.name}`.length);
    const hits = view.hits ? theme.fg("warning", ` · ${view.hits.length} hit${view.hits.length === 1 ? "" : "s"}`) : "";
    const text = `${arrow} ${statusIcon(theme, job)} #${job.id} ${name}${hits}${rest}`;
    if (!isSelected) return text;
    return theme.bg("selectedBg", `${text}${" ".repeat(Math.max(0, textWidth - visibleWidth(text)))}`);
  }

  function section(view: JobView, rows: number): string[] {
    const { job } = view;
    const lines: string[] = [];
    const indent = theme.fg("dim", "  │ ");
    let budget = rows;
    if (!view.hits && budget >= 3) {
      lines.push(`${indent}${theme.fg("muted", `$ ${job.command.replace(/\s+/g, " ")}`)}`);
      budget--;
    }
    const source = view.hits ?? manager.tail(job, 2000).map((text) => ({ text, ranges: [] as Range[] }));
    if (source.length === 0) {
      lines.push(`${indent}${theme.fg("dim", view.hits ? "(no matching lines)" : "(no output yet)")}`);
      return lines;
    }
    maxScroll.set(job.id, Math.max(0, source.length - budget));
    const back = Math.min(scrollBack.get(job.id) ?? 0, maxScroll.get(job.id) ?? 0);
    scrollBack.set(job.id, back);
    const end = source.length - back;
    for (const hit of source.slice(Math.max(0, end - budget), end)) lines.push(`${indent}${highlight(hit.text, hit.ranges, mark)}`);
    return lines;
  }

  function render(width: number): string[] {
    syncExpanded();
    const height = Math.max(8, tui.terminal.rows - 2);
    const inner = Math.max(1, width - 2);
    const textWidth = Math.max(1, inner - 2);
    const row = (value: string) => `${border("┃")} ${truncateToWidth(value, textWidth, "…", true)} ${border("┃")}`;
    const rule = border(`┣${"━".repeat(inner)}┫`);
    const list = views();
    const active = currentId(list);
    const running = manager.running().length;
    const title = truncateToWidth(border(`\x1b[1m ⚙ [jobs] ${running} running · ${manager.jobs.length} total \x1b[22m`), inner);
    const lines = [border("┏") + title + border(`${"━".repeat(Math.max(0, inner - visibleWidth(title)))}┓`)];
    targets = [{ kind: "search" }];
    const focused = handle?.isFocused() ?? false;
    const typing = editing && focused;
    const cursor = typing ? "\x1b[7m \x1b[27m" : "";
    const searchText = query || editing
      ? `${theme.fg("accent", "⌕")} ${query}${cursor}${matcher ? theme.fg("dim", ` · ${list.length}/${manager.jobs.length} jobs`) : ""}`
      : theme.fg("dim", "⌕ / to search jobs and logs (fuzzy, related words)");
    lines.push(row(searchText), rule);
    targets.push({ kind: "search" }, { kind: "search" });
    const body = height - lines.length - 3;
    const push = (text: string, target: Target) => { lines.push(row(text)); targets.push(target); };
    if (manager.jobs.length === 0) {
      push(theme.fg("muted", "No background jobs yet."), { kind: "search" });
      push(theme.fg("dim", "The agent starts them with the job tool."), { kind: "search" });
    } else if (list.length === 0) {
      push(theme.fg("muted", `Nothing matches “${query}”.`), { kind: "search" });
    } else {
      const index = Math.max(0, list.findIndex((view) => view.job.id === active));
      const headerRows = Math.min(list.length, body);
      const first = Math.max(0, Math.min(list.length - headerRows, index - headerRows + 1));
      const shown = list.slice(first, first + headerRows);
      const open = shown.filter((view) => expanded.has(view.job.id));
      const spare = Math.max(0, body - shown.length);
      const each = open.length ? Math.floor(spare / open.length) : 0;
      let bonus = open.length ? spare - each * open.length : 0;
      for (const view of shown) {
        push(header(view, view.job.id === active, textWidth), { kind: "header", id: view.job.id });
        if (!expanded.has(view.job.id)) continue;
        let rows = each;
        if (view.job.id === active || view === open.at(-1)) { rows += bonus; bonus = 0; }
        if (rows <= 0) continue;
        for (const text of section(view, rows)) push(text, { kind: "log", id: view.job.id });
      }
    }
    while (lines.length < height - 3) push("", { kind: "search" });
    const back = active === undefined ? 0 : scrollBack.get(active) ?? 0;
    let help = "click to focus · /jobs to close";
    if (typing) help = "type to search · Enter done · Esc clear";
    else if (focused) help = "↑↓ job · Enter/←→ fold · a fold all · / search · PgUp/PgDn log · x stop · c clear · Esc close";
    const position = back ? theme.fg("warning", `↑ ${back} lines back · `) : "";
    lines.push(rule, row(`${position}${theme.fg("dim", help)}`), border(`┗${"━".repeat(inner)}┛`));
    return lines;
  }

  function handleMouse(event: TuiMouseEvent) {
    const target = targets[event.y];
    if (event.type === "wheel") {
      const id = target && target.kind !== "search" ? target.id : currentId(views());
      scroll(id, -(event.wheelDelta ?? 0) * 3);
      tui.requestRender();
      return { handled: true };
    }
    if ((event.type === "press" || event.type === "click") && event.button === "left") {
      if (event.type === "click" && target?.kind === "header") {
        toggle(target.id);
        selected = target.id;
      } else if (event.type === "click" && target?.kind === "log") {
        selected = target.id;
      } else if (event.type === "click" && event.y === 1) {
        editing = true;
      }
      handle?.focus();
      tui.requestRender();
      return { handled: true, focus: true };
    }
  }

  function handleSearchInput(data: string) {
    if (matchesKey(data, "escape")) { setQuery(""); editing = false; }
    else if (matchesKey(data, "enter") || matchesKey(data, "return") || matchesKey(data, "down")) editing = false;
    else if (matchesKey(data, "backspace")) setQuery(query.slice(0, -1));
    else if (matchesKey(data, "ctrl+u")) setQuery("");
    else if (!/[\x00-\x1f\x7f]/.test(data)) setQuery(query + data);
  }

  function handleInput(data: string) {
    if (editing) { handleSearchInput(data); tui.requestRender(); return; }
    const list = views();
    const id = currentId(list);
    if (matchesKey(data, "escape")) {
      if (query) setQuery("");
      else { close(); return; }
    } else if (data === "/") editing = true;
    else if (matchesKey(data, "up") || data === "k") select(-1);
    else if (matchesKey(data, "down") || data === "j") select(1);
    else if (matchesKey(data, "enter") || matchesKey(data, "return") || data === " ") toggle(id);
    else if (matchesKey(data, "right") || data === "l") toggle(id, true);
    else if (matchesKey(data, "left") || data === "h") toggle(id, false);
    else if (data === "a") {
      const open = list.some((view) => !expanded.has(view.job.id));
      for (const view of list) toggle(view.job.id, open);
    } else if (matchesKey(data, "pageUp")) scroll(id, 10);
    else if (matchesKey(data, "pageDown")) scroll(id, -10);
    else if (matchesKey(data, "end") || data === "G") { if (id !== undefined) scrollBack.set(id, 0); }
    else if (data === "x") { if (id !== undefined) manager.stop(id); }
    else if (data === "c") { manager.clearFinished(); selected = undefined; }
    tui.requestRender();
  }

  const component: Component = { render, handleMouse, handleInput, invalidate() {} };

  function focus() {
    if (!handle) return;
    handle.focus();
    tui.requestRender();
  }

  function open() {
    if (handle) { focus(); return; }
    onOpen();
    handle = tui.showOverlay(component, {
      anchor: "top-right", width: "45%", minWidth: 40, maxHeight: "100%", margin: { top: 1, right: 1 },
      visible: canShow, nonCapturing: true,
    });
    releaseOutside = releaseFocusOnOutsideClick(tui, handle);
    unsubscribe = manager.onChange(() => tui.requestRender());
    timer = setInterval(() => { if (manager.running().length) tui.requestRender(); }, 1000);
    timer.unref();
    focus();
  }

  function close() {
    if (timer) clearInterval(timer);
    timer = undefined;
    unsubscribe?.();
    unsubscribe = undefined;
    releaseOutside?.();
    releaseOutside = undefined;
    handle?.hide();
    handle = undefined;
    editing = false;
  }

  return {
    open, close, focus,
    toggle() {
      if (!handle) open();
      else if (!handle.isFocused()) focus();
      else close();
    },
    show(id: number) { selected = id; expanded.add(id); open(); },
    isOpen: () => handle !== undefined,
    isFocused: () => handle?.isFocused() ?? false,
    canShow: () => canShow(tui.terminal.columns, tui.terminal.rows),
  };
}
