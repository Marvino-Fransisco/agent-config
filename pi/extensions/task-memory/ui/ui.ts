import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type TUI } from "@earendil-works/pi-tui";
import { paintPendingMessage } from "../../shared/pending-message.ts";
import { contextLevel, derivePhase, PHASE_ICON } from "../phase/phase.ts";
import type { WidgetState } from "./ui.types.ts";
import { stepProgress } from "../state/state.ts";

const BLUE = "\x1b[38;2;90;175;255m";
const RESET = "\x1b[39m";
const TICK_MS = 240;
const STARS = ["·", "∙", "⋅", "∗", "✢", "✣", "✤", "✥", "✳", "✺", "❄", "✺", "✳", "✥", "✤", "✣", "✢", "∗", "⋅", "∙"];

function animatePhase(text: string, frame: number): string {
  let out = "";
  for (let index = 0; index < text.length; index++) {
    const wave = (Math.sin(frame * 0.24 - index * 0.45) + 1) / 2;
    out += `\x1b[38;2;${Math.round(45 + wave * 80)};${Math.round(125 + wave * 75)};255m${text[index]}`;
  }
  return `${out}\x1b[39m`;
}

export function installWidget(
  ctx: ExtensionContext,
  getState: () => WidgetState,
  setRerender: (callback: (() => void) | undefined) => void,
  onReady: (tui: TUI, theme: Theme) => void,
): void {
  ctx.ui.setWidget("task-memory", (tui, theme) => {
    let frame = 0;
    let timer: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      const { phase, statusLines } = getState();
      const active = phase.running || phase.compacting || phase.resuming || Boolean(statusLines?.().phaseLabel);
      if (active && !timer) {
        timer = setInterval(() => { frame++; tui.requestRender(); }, TICK_MS);
        timer.unref();
      }
      if (!active && timer) { clearInterval(timer); timer = undefined; }
      tui.requestRender();
    };
    setRerender(refresh);
    onReady(tui, theme);
    refresh();
    return {
      dispose() { if (timer) clearInterval(timer); setRerender(undefined); },
      invalidate() {},
      render(width: number): string[] {
        const { task, phase: input, percent, thresholds, baseline, pendingMessage, pendingIndicator, renderAbortPrompt, statusLines } = getState();
        const phase = derivePhase({
          ...input,
          hasTask: task !== null,
          stepDoing: task?.steps.some((s) => s.status === "doing") ?? false,
        });

        const extra = statusLines?.() ?? { lines: [] };
        const phaseLabel = input.compacting || input.handoff || input.resuming ? undefined : extra.phaseLabel;
        const active = input.running || input.compacting || input.resuming || Boolean(phaseLabel);
        const icon = `${BLUE}${active ? STARS[frame % STARS.length] : PHASE_ICON[phase]}${RESET}`;
        const label = !phaseLabel && phase === "idle" ? theme.fg("muted", phase) : animatePhase(phaseLabel ?? phase, frame);
        const head = `${icon} ${label}`;
        const stats = extra.suffix ?? "";
        const progress = stepProgress(task);
        const counter = progress ? ` · ${progress}` : "";
        const room = width - visibleWidth(head + counter + stats + " · ");
        const title = room >= 3 ? " · " + truncateToWidth(task?.title ?? "no active task", room, "...") : "";
        const summary = head + theme.fg("muted", title + counter);
        const lines: string[] = [];
        if (pendingMessage && width > 0) {
          const padding = width > 4 ? 1 : 0;
          const indent = width > 4 ? 2 : 0;
          const wrapped = pendingMessage.split("\n").flatMap((text) => wrapTextWithAnsi(text, Math.max(1, width - padding * 2 - indent)));
          wrapped.forEach((line, index) => {
            const mark = indent ? (index === 0 ? "❯ " : "  ") : "";
            const content = " ".repeat(padding) + mark + line;
            lines.push(paintPendingMessage(content + " ".repeat(Math.max(0, width - visibleWidth(content)))));
          });
          if (pendingIndicator) lines.push(truncateToWidth(pendingIndicator, width, "…"));
        }
        lines.push(...(renderAbortPrompt?.(width) ?? []));
        if (lines.length) lines.push("");
        lines.push(truncateToWidth(summary + stats, width, "…"));
        lines.push(...extra.lines.map((line) => truncateToWidth(theme.fg("muted", line), width, "…")));
        const lvl = contextLevel(percent, thresholds, baseline);

        if (percent !== null && lvl === "must") {
          lines.push(truncateToWidth(`\x1b[1;97;41m !! CONTEXT ${percent.toFixed(0)}% — MUST HANDOFF + COMPACT NOW !! \x1b[0m`, width, "…"));
        } else if (percent !== null && lvl === "warn") {
          lines.push(truncateToWidth(theme.fg("warning", `⚠ context ${percent.toFixed(0)}% — handoff + compact at the next step boundary`), width, "…"));
        }
        return lines;
      },
    };
  }, { placement: "aboveEditor" });
}
