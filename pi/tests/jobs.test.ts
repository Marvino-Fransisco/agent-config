import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { TuiAltScreen, type Terminal } from "@earendil-works/pi-tui";
import extension from "../extensions/jobs/index.ts";
import { JobManager, maxLogBytes } from "../extensions/jobs/manager.ts";
import { createJobsPanel } from "../extensions/jobs/panel.ts";
import { createMatcher } from "../extensions/jobs/search.ts";

const plainTheme = { fg: (_: string, value: string) => value, bg: (_: string, value: string) => value } as Theme;

async function until(check: () => boolean, timeout = 5000) {
  const started = Date.now();
  while (!check()) {
    if (Date.now() - started > timeout) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function tempManager(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), "pi-jobs-test-"));
  const manager = new JobManager(dir);
  t.after(() => { manager.stopAll(); rmSync(dir, { recursive: true, force: true }); });
  return manager;
}

test("a job captures stdout and stderr to memory and its log file, then records the exit code", async (t) => {
  const manager = tempManager(t);
  const job = manager.start("echo out; echo err 1>&2; printf 'progress 1\\rprogress 2\\n'; exit 3", { cwd: process.cwd(), name: "demo" });
  assert.equal(job.status, "running");
  await until(() => job.status !== "running");
  assert.equal(job.status, "failed");
  assert.equal(job.exitCode, 3);
  assert.deepEqual([...manager.tail(job, 10)].sort(), ["err", "out", "progress 2"]);
  const log = readFileSync(job.logPath, "utf8");
  assert.match(log, /^\$ echo out/);
  assert.match(log, /out\n/);
  assert.match(log, /err\n/);
});

test("stop terminates the whole process group", async (t) => {
  const manager = tempManager(t);
  const job = manager.start("sleep 30 & echo child $!; wait", { cwd: process.cwd() });
  await until(() => manager.tail(job, 5).some((line) => line.startsWith("child ")));
  const childPid = Number(manager.tail(job, 5).find((line) => line.startsWith("child "))!.split(" ")[1]);
  assert.equal(manager.stop(job.id), true);
  assert.equal(job.status, "stopped");
  assert.equal(manager.stop(job.id), false);
  await until(() => { try { process.kill(childPid, 0); return false; } catch { return true; } });
});

test("the job tool reports output and stops a running job", async (t) => {
  const tools: Record<string, { execute: (...args: unknown[]) => Promise<{ content: { text: string }[] }> }> = {};
  const handlers: Record<string, (...args: unknown[]) => unknown> = {};
  extension({
    events: { on() {}, emit() {} },
    on: (name: string, handler: (...args: unknown[]) => unknown) => { handlers[name] = handler; },
    registerCommand() {}, registerShortcut() {},
    registerTool: (tool: { name: string }) => { tools[tool.name] = tool as never; },
  } as never);
  t.after(() => handlers.session_shutdown?.({}, {}));
  const run = async (params: object) => (await tools.job.execute("call", params, undefined, undefined, { cwd: "/tmp" })).content[0].text;
  assert.match(await run({ action: "start", command: "pwd; echo ready; sleep 30", name: "server" }), /^Started #1 server · running/);
  let logs = "";
  for (let i = 0; i < 100 && !logs.includes("ready"); i++) {
    logs = await run({ action: "logs", id: 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(logs, /\/tmp\nready/);
  assert.match(await run({ action: "list" }), /#1 server · running/);
  assert.match(await run({ action: "stop", id: 1 }), /^Stopped #1 server · stopped/);
  await assert.rejects(run({ action: "logs", id: 9 }), /No job #9/);
  await assert.rejects(run({ action: "start" }), /command is required/);
});

function panelHarness(t: { after(fn: () => void): void }, manager: JobManager) {
  let input!: (data: string) => void;
  const tui = new TuiAltScreen({
    columns: 120, rows: 30, start(onInput: (data: string) => void) { input = onInput; }, stop() {}, hideCursor() {}, showCursor() {}, write() {},
  } as unknown as Terminal);
  tui.start();
  t.after(() => tui.stop({ preserveScreen: true }));
  const editor = { render: () => ["main chat"], invalidate() {}, handleInput() {} };
  tui.setLayoutRoot(editor);
  tui.setFocus(editor);
  const panel = createJobsPanel(tui, plainTheme, manager);
  const screen = () => { tui.renderNow(); return tui.getScreenLines().map((line) => stripVTControlCharacters(line)); };
  const send = (...keys: string[]) => { for (const key of keys) input(key); };
  const click = (x: number, y: number) => send(`\x1b[<0;${x + 1};${y + 1}M`, `\x1b[<0;${x + 1};${y + 1}m`);
  return { tui, panel, editor, screen, send, click };
}

test("opening the jobs panel focuses it; a click anywhere in Main gives focus back to Main", async (t) => {
  const manager = tempManager(t);
  const { tui, panel, editor, screen, click } = panelHarness(t, manager);
  panel.open();
  const frame = screen();
  assert.equal(panel.isFocused(), true);
  assert.ok(frame.some((line) => line.includes("[jobs] 0 running · 0 total")));
  assert.ok(frame.some((line) => line.includes("No background jobs yet.")));
  const column = frame.find((line) => line.includes("[jobs]"))!.indexOf("┏");
  assert.ok(column > 50, "panel is anchored on the right");
  assert.ok(frame[0].startsWith("main chat"));
  click(5, 10);
  assert.equal(panel.isFocused(), false);
  assert.equal((tui as unknown as { getFocusedComponent(): unknown }).getFocusedComponent(), editor);
  click(column + 5, 4);
  assert.equal(panel.isFocused(), true);
  click(5, 10);
  panel.toggle();
  assert.equal(panel.isOpen(), true);
  assert.equal(panel.isFocused(), true);
  panel.toggle();
  assert.equal(panel.isOpen(), false);
  assert.ok(!screen().some((line) => line.includes("[jobs]")));
});

test("jobs fold and unfold; running jobs start expanded with their latest log lines", async (t) => {
  const manager = tempManager(t);
  const done = manager.start("for i in $(seq 1 200); do echo line $i; done", { cwd: process.cwd(), name: "counter" });
  await until(() => done.status !== "running");
  const live = manager.start("echo server ready on port 3000; sleep 30", { cwd: process.cwd(), name: "server" });
  await until(() => manager.tail(live, 5).some((line) => line.includes("ready")));
  const { panel, screen, send } = panelHarness(t, manager);
  panel.open();
  let frame = screen();
  assert.ok(frame.some((line) => line.includes("▸ ✓ #1 counter · exited (code 0)")));
  assert.ok(frame.some((line) => line.includes("▾ ● #2 server · running")));
  assert.ok(frame.some((line) => line.includes("│ server ready on port 3000")));
  assert.ok(!frame.some((line) => line.includes("line 200")));
  send("\x1b[A", "\r");
  frame = screen();
  assert.ok(frame.some((line) => line.includes("▾ ✓ #1 counter")));
  assert.ok(frame.some((line) => line.includes("line 200")));
  assert.ok(!frame.some((line) => /line 1\s*┃/.test(line)));
  send("a");
  frame = screen();
  assert.ok(frame.some((line) => line.includes("▸ ✓ #1 counter")) && frame.some((line) => line.includes("▸ ● #2 server")));
  assert.ok(!frame.some((line) => line.includes("server ready")));
});

test("panel search filters jobs and log lines by fuzzy and related keywords", async (t) => {
  const manager = tempManager(t);
  const api = manager.start("echo compiled ok; echo 'Uncaught TypeError: x is undefined'; echo done", { cwd: process.cwd(), name: "api-build" });
  const web = manager.start("echo listening on http://localhost:5173", { cwd: process.cwd(), name: "web-dev" });
  await until(() => api.status !== "running" && web.status !== "running");
  const { panel, screen, send } = panelHarness(t, manager);
  panel.open();
  send("/", ..."eror");
  let frame = screen();
  assert.ok(frame.some((line) => line.includes("⌕ eror")));
  assert.ok(frame.some((line) => line.includes("▾ ✓ #1 api-build · 1 hit · exited")));
  assert.ok(frame.some((line) => line.includes("│ Uncaught TypeError: x is undefined")));
  assert.ok(!frame.some((line) => line.includes("compiled ok")));
  assert.ok(!frame.some((line) => line.includes("web-dev")));
  send("\x1b");
  send("/", ..."server");
  frame = screen();
  assert.ok(frame.some((line) => line.includes("web-dev")));
  assert.ok(frame.some((line) => line.includes("listening on")));
  assert.ok(!frame.some((line) => line.includes("api-build")));
  send("\r", "\x1b");
  frame = screen();
  assert.ok(frame.some((line) => line.includes("api-build")) && frame.some((line) => line.includes("web-dev")));
  assert.equal(panel.isOpen(), true);
});

test("the search cursor shows only while the jobs panel has focus", async (t) => {
  const manager = tempManager(t);
  const { tui, panel, send, click } = panelHarness(t, manager);
  const searchRow = () => {
    tui.renderNow();
    return tui.getScreenLines().find((line) => line.includes("⌕"))!;
  };
  panel.open();
  send("/", ..."api");
  assert.ok(searchRow().includes("\x1b[7m \x1b[27m"));
  assert.ok(tui.getScreenLines().some((line) => line.includes("type to search")));
  click(5, 10);
  assert.equal(panel.isFocused(), false);
  assert.ok(!searchRow().includes("\x1b[7m"));
  assert.ok(searchRow().includes("api"));
  assert.ok(!tui.getScreenLines().some((line) => line.includes("type to search")));
  panel.focus();
  assert.ok(searchRow().includes("\x1b[7m \x1b[27m"));
});

test("search matches exact words, prefixes, typos, word forms and related concepts", () => {
  const match = (query: string, text: string) => Boolean(createMatcher(query)!.match(text));
  assert.ok(match("error", "Error: boom"));
  assert.ok(match("eror", "fatal error here"));
  assert.ok(match("fail", "3 tests failed"));
  assert.ok(match("error", "Uncaught Exception in handler"));
  assert.ok(match("crash", "panic: runtime error"));
  assert.ok(match("server ready", "Listening on http://localhost:3000"));
  assert.ok(match("comp", "compiled successfully"));
  assert.ok(match("port", "EADDRINUSE: address already in use :::8080") === false);
  assert.ok(match("api", "ApiGateway started"));
  assert.ok(!match("error", "all good"));
  assert.ok(!match("error warning", "Error only"));
  assert.ok(createMatcher("wdv")!.match("web-dev", { loose: true }));
  assert.equal(createMatcher("  "), undefined);
});

test("job logs are capped on disk, and stale or finished log folders are removed", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "pi-jobs-root-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "999999"));
  writeFileSync(join(root, "999999", "1.log"), "old");
  mkdirSync(join(root, "notes"));
  const manager = new JobManager(join(root, String(process.pid)));
  assert.ok(!existsSync(join(root, "999999")), "folders of dead Pi processes are pruned");
  assert.ok(existsSync(join(root, "notes")));
  const job = manager.start(`node -e "const s='x'.repeat(1023)+'\\\\n'; for (let i = 0; i < 7000; i++) process.stdout.write(s)"`, { cwd: process.cwd() });
  await until(() => job.status !== "running", 15000);
  const size = statSync(job.logPath).size;
  assert.ok(size <= maxLogBytes + 1024 * 128, `log stays near the cap (${size})`);
  assert.match(readFileSync(job.logPath, "utf8"), /^\[log truncated/);
  manager.dispose();
  assert.ok(!existsSync(manager.logDir));
  assert.throws(() => manager.start("echo hi", { cwd: process.cwd() }), /closed/);
});
