import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export type JobStatus = "running" | "exited" | "failed" | "stopped";

export interface Job {
  id: number;
  name: string;
  command: string;
  cwd: string;
  pid?: number;
  status: JobStatus;
  exitCode?: number | null;
  signal?: string | null;
  startedAt: number;
  endedAt?: number;
  logPath: string;
  lines: string[];
  partial: string;
  revision: number;
  logBytes: number;
}

const maxLines = 2000;
export const maxLogBytes = 5 * 1024 * 1024;

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export function pruneStaleLogDirs(root: string, alive = isAlive) {
  let entries: string[];
  try { entries = readdirSync(root); } catch { return []; }
  const removed = entries.filter((name) => /^\d+$/.test(name) && Number(name) !== process.pid && !alive(Number(name)));
  for (const name of removed) rmSync(join(root, name), { recursive: true, force: true });
  return removed;
}

export function stripControls(text: string) {
  return text.replace(/\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}

export function formatDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m${String(seconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`;
}

export function describeJob(job: Job, now = Date.now()) {
  const runtime = formatDuration((job.endedAt ?? now) - job.startedAt);
  let state: string = job.status;
  if (job.status === "exited" || job.status === "failed") state = `${job.status} (${job.signal ?? `code ${job.exitCode}`})`;
  return `#${job.id} ${job.name} · ${state} · ${runtime}${job.pid ? ` · pid ${job.pid}` : ""}`;
}

export class JobManager {
  readonly jobs: Job[] = [];
  private readonly children = new Map<number, ChildProcess>();
  private readonly listeners = new Set<() => void>();
  private nextId = 1;
  private disposed = false;
  readonly logDir: string;

  constructor(logDir = join(tmpdir(), "pi-jobs", String(process.pid))) {
    this.logDir = logDir;
    pruneStaleLogDirs(dirname(logDir));
  }

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  get(id: number) {
    return this.jobs.find((job) => job.id === id);
  }

  running() {
    return this.jobs.filter((job) => job.status === "running");
  }

  start(command: string, options: { name?: string; cwd: string; shell?: string }) {
    if (this.disposed) throw new Error("Background jobs are closed for this session.");
    mkdirSync(this.logDir, { recursive: true });
    const id = this.nextId++;
    const name = options.name?.trim() || command.trim().split("\n")[0].slice(0, 40);
    const job: Job = {
      id, name, command, cwd: options.cwd, status: "running", startedAt: Date.now(),
      logPath: join(this.logDir, `${id}.log`), lines: [], partial: "", revision: 0, logBytes: 0,
    };
    this.writeLog(job, `$ ${command}\n`, true);
    this.jobs.push(job);
    const child = spawn(options.shell ?? process.env.SHELL ?? "/bin/sh", ["-c", command], {
      cwd: options.cwd, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, FORCE_COLOR: "0" },
    });
    job.pid = child.pid;
    this.children.set(id, child);
    const append = (chunk: Buffer) => this.append(job, chunk.toString("utf8"));
    child.stdout?.on("data", append);
    child.stderr?.on("data", append);
    child.on("error", (error) => {
      this.append(job, `\n[job error] ${error.message}\n`);
      this.finish(job, "failed", null, null);
    });
    child.on("close", (code, signal) => {
      this.children.delete(id);
      if (job.status !== "running") return;
      this.finish(job, code === 0 ? "exited" : "failed", code, signal);
    });
    this.emit();
    return job;
  }

  private writeLog(job: Job, text: string, reset = false) {
    if (this.disposed) return;
    try {
      const size = Buffer.byteLength(text);
      if (reset || job.logBytes + size > maxLogBytes) {
        const header = reset ? "" : `[log truncated at ${maxLogBytes} bytes; older output dropped]\n`;
        writeFileSync(job.logPath, header + text);
        job.logBytes = Buffer.byteLength(header) + size;
      } else {
        appendFileSync(job.logPath, text);
        job.logBytes += size;
      }
    } catch (error) {
      job.lines.push(`[job log error] ${(error as Error).message}`);
    }
  }

  private append(job: Job, text: string) {
    this.writeLog(job, text);
    const parts = (job.partial + stripControls(text.replace(/\r\n/g, "\n").replace(/\t/g, "  "))).split("\n");
    job.partial = parts.pop() ?? "";
    for (const part of parts) job.lines.push(part.slice(part.lastIndexOf("\r") + 1));
    if (job.lines.length > maxLines) job.lines.splice(0, job.lines.length - maxLines);
    job.revision++;
    this.emit();
  }

  private finish(job: Job, status: JobStatus, code: number | null, signal: string | null) {
    if (job.partial) { job.lines.push(job.partial); job.partial = ""; }
    job.status = status;
    job.exitCode = code;
    job.signal = signal;
    job.endedAt = Date.now();
    job.revision++;
    this.emit();
  }

  tail(job: Job, count: number) {
    const lines = job.partial ? [...job.lines, job.partial] : job.lines;
    return lines.slice(-Math.max(1, count));
  }

  stop(id: number, graceMs = 3000) {
    const job = this.get(id);
    const child = this.children.get(id);
    if (!job || !child || job.status !== "running") return false;
    const pid = child.pid;
    const signal = (name: NodeJS.Signals) => {
      try {
        if (pid) process.kill(-pid, name);
        else child.kill(name);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") this.append(job, `\n[job error] ${(error as Error).message}\n`);
      }
    };
    signal("SIGTERM");
    const timer = setTimeout(() => { if (this.children.has(id)) signal("SIGKILL"); }, graceMs);
    timer.unref();
    this.finish(job, "stopped", null, "SIGTERM");
    return true;
  }

  stopAll() {
    for (const job of this.running()) this.stop(job.id, 0);
  }

  dispose() {
    this.stopAll();
    this.disposed = true;
    this.listeners.clear();
    rmSync(this.logDir, { recursive: true, force: true });
  }

  clearFinished() {
    for (let i = this.jobs.length - 1; i >= 0; i--) if (this.jobs[i].status !== "running") this.jobs.splice(i, 1);
    this.emit();
  }
}
