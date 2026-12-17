import { isAbsolute, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { describeJob, JobManager } from "./manager.ts";
import { createJobsPanel } from "./panel.ts";
import { createMatcher } from "./search.ts";

const actions = ["start", "list", "logs", "stop"] as const;

export default function (pi: ExtensionAPI) {
  let manager: JobManager | undefined;
  let panel: ReturnType<typeof createJobsPanel> | undefined;
  let unsubscribeStatus: (() => void) | undefined;

  const jobs = () => (manager ??= new JobManager());
  const dismissCompetingPanels = () => {
    pi.events?.emit("ui:dashboard:dismiss", undefined);
    pi.events?.emit("ui:panel:opening", { name: "jobs" });
  };
  pi.events?.on("ui:panel:opening", (data) => { if ((data as { name: string }).name !== "jobs") panel?.close(); });

  function updateStatus(ctx: ExtensionContext) {
    const running = jobs().running().length;
    ctx.ui.setStatus("jobs", running ? ctx.ui.theme.fg("warning", `⚙ ${running} job${running === 1 ? "" : "s"} · /jobs`) : undefined);
  }

  pi.on("session_start", (_event, ctx) => {
    unsubscribeStatus?.();
    unsubscribeStatus = undefined;
    if (ctx.mode !== "tui") return;
    unsubscribeStatus = jobs().onChange(() => updateStatus(ctx));
    updateStatus(ctx);
    ctx.ui.setWidget("jobs-overlay", (tui, theme) => {
      panel?.close();
      panel = createJobsPanel(tui, theme, jobs(), dismissCompetingPanels);
      return { invalidate() {}, render: () => [] };
    });
  });

  pi.on("session_shutdown", () => {
    panel?.close();
    panel = undefined;
    unsubscribeStatus?.();
    unsubscribeStatus = undefined;
    manager?.dispose();
    manager = undefined;
  });

  const showPanel = (ctx: ExtensionContext) => {
    if (panel?.canShow()) { panel.toggle(); return; }
    const list = jobs().jobs.map((job) => describeJob(job)).join("\n");
    ctx.ui.notify(list || "No background jobs yet.", "info");
  };

  pi.registerCommand("jobs", {
    description: "Show background jobs started by the agent, with live logs",
    handler: async (_args, ctx) => showPanel(ctx),
  });
  pi.registerShortcut("alt+j", {
    description: "Toggle the background jobs panel",
    handler: async (ctx) => showPanel(ctx),
  });

  pi.registerTool({
    name: "job",
    label: "Background job",
    description: "Run a long-lived shell command in the background (dev servers, watchers, long builds or tests) and inspect it later. Actions: start(command, name?, cwd?) returns at once with an id and log path; list; logs(id, lines?, query?) returns the latest output, or only lines matching query (fuzzy, typo-tolerant, related words such as error/fail/exception); stop(id) terminates the whole process group. The user can watch jobs and logs live with /jobs.",
    promptSnippet: "Run long-lived commands in the background and read their logs",
    promptGuidelines: [
      "Use job start instead of bash with & or nohup for servers, watchers and long-running commands, then poll with job logs.",
      "Stop jobs you started with job stop once they are no longer needed.",
    ],
    executionMode: "sequential",
    parameters: Type.Object({
      action: Type.Union(actions.map((action) => Type.Literal(action))),
      command: Type.Optional(Type.String({ minLength: 1, description: "Shell command for start." })),
      name: Type.Optional(Type.String({ maxLength: 60, description: "Short label for start." })),
      cwd: Type.Optional(Type.String({ description: "Working directory for start; defaults to the session cwd." })),
      id: Type.Optional(Type.Number({ description: "Job id for logs and stop." })),
      lines: Type.Optional(Type.Number({ minimum: 1, maximum: 500, description: "Lines of output for logs (default 60)." })),
      query: Type.Optional(Type.String({ maxLength: 200, description: "Keywords for logs: return only matching lines." })),
    }, { additionalProperties: false }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const text = (value: string) => ({ content: [{ type: "text" as const, text: value }], details: undefined });
      const manager = jobs();
      const find = () => {
        if (params.id === undefined) throw new Error("id is required.");
        const job = manager.get(params.id);
        if (!job) throw new Error(`No job #${params.id}. Use action list.`);
        return job;
      };
      if (params.action === "start") {
        if (!params.command?.trim()) throw new Error("command is required for start.");
        const cwd = params.cwd ? (isAbsolute(params.cwd) ? params.cwd : resolve(ctx.cwd, params.cwd)) : ctx.cwd;
        const job = manager.start(params.command, { name: params.name, cwd });
        return text(`Started ${describeJob(job)}\nLog: ${job.logPath}`);
      }
      if (params.action === "list") {
        return text(manager.jobs.length ? manager.jobs.map((job) => describeJob(job)).join("\n") : "No background jobs.");
      }
      const job = find();
      if (params.action === "stop") {
        const stopped = manager.stop(job.id);
        return text(stopped ? `Stopped ${describeJob(job)}` : `Not running: ${describeJob(job)}`);
      }
      const matcher = params.query ? createMatcher(params.query) : undefined;
      if (matcher) {
        const hits = manager.tail(job, 2000).filter((line) => matcher.match(line));
        const shown = hits.slice(-(params.lines ?? 60));
        return text(`${describeJob(job)}\nLog: ${job.logPath}\n${hits.length} matching line(s) for "${params.query}"${shown.length < hits.length ? `, last ${shown.length}` : ""}\n${shown.join("\n")}`);
      }
      const tail = manager.tail(job, params.lines ?? 60);
      return text(`${describeJob(job)}\nLog: ${job.logPath}\n${tail.join("\n") || "(no output yet)"}`);
    },
  });
}
