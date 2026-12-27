import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import assert from "node:assert/strict";
import { createRunStats, formatDuration, formatTokens, TIPS } from "../extensions/ui/widget/run-stats.ts";

test("tips include fullscreen prompt navigation", () => {
  assert.ok(TIPS.some(tip => /Ctrl\+Shift\+↑.*Ctrl\+Shift\+↓.*prompts.*fullscreen/.test(tip)));
});

test("formats durations and token counts", () => {
  assert.equal(formatDuration(5_400), "5s");
  assert.equal(formatDuration(121_000), "2m 1s");
  assert.equal(formatDuration(3_725_000), "1h 2m 5s");
  assert.equal(formatTokens(950), "950");
  assert.equal(formatTokens(12_345), "12.3k");
  assert.equal(formatTokens(2_000_000), "2M");
});

test("tracks a run from prompt to settle and feeds the task-memory status line", () => {
  const handlers = new Map<string, (event: unknown) => void>();
  const listeners = new Map<string, (data: unknown) => void>();
  let changes = 0;
  let now = 1_000;
  const pi = {
    on: (name: string, handler: (event: unknown) => void) => { handlers.set(name, handler); },
    events: {
      on: (name: string, handler: (data: unknown) => void) => { listeners.set(name, handler); },
      emit: (name: string) => { if (name === "ui:status-lines:changed") changes++; },
    },
  };
  const stats = createRunStats(pi as never, () => now, () => 0, "UTC");
  const plain = (width = 200) => stats.lines(width).map((line) => stripVTControlCharacters(line));
  assert.deepEqual(plain(), []);

  handlers.get("agent_start")!({});
  now += 61_000;
  handlers.get("message_end")!({ message: { role: "assistant", usage: { input: 1_000, output: 12_300, cacheRead: 9_000, cacheWrite: 0, cost: { total: 0.29 } } } });
  handlers.get("message_end")!({ message: { role: "user", usage: { input: 99, output: 99 } } });
  assert.deepEqual(plain(), ["(1m 1s · ↑ 10k in · ↓ 12.3k out · 90% cached)", `  ⎿ Tip: ${TIPS[2]}`]);

  handlers.get("agent_start")!({});
  now += 60_000;
  handlers.get("agent_settled")!({});
  now += 99_000;
  assert.deepEqual(plain(), ["(Done in 2m 1s · done 12:02 AM · ↑ 10k in · ↓ 12.3k out · 90% cached)"]);

  const request: { suffix?: string; lines: string[] } = { lines: [] };
  listeners.get("ui:status-lines")!(request);
  assert.equal(stripVTControlCharacters(request.suffix ?? ""), " (Done in 2m 1s · done 12:02 AM · ↑ 10k in · ↓ 12.3k out · 90% cached)");
  assert.deepEqual(request.lines, []);
  assert.equal(changes, 3);

  handlers.get("agent_start")!({});
  handlers.get("message_end")!({ message: { role: "assistant", stopReason: "aborted", usage: { input: 5, output: 1 } } });
  handlers.get("agent_settled")!({});
  assert.match(plain()[0], /^\(Stopped after 0s · stopped 12:03 AM · ↑ 5 in · ↓ 1 out\)$/);
  const running: { suffix?: string; lines: string[] } = { lines: [] };
  handlers.get("agent_start")!({});
  listeners.get("ui:status-lines")!(running);
  assert.match(stripVTControlCharacters(running.suffix ?? ""), /^ \(0s · ↑ 0 in · ↓ 0 out\)$/);
  assert.deepEqual(running.lines.map((line) => stripVTControlCharacters(line)), [`  ⎿ Tip: ${TIPS[0]}`]);
});
