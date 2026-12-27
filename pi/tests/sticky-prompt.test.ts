import { test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import assert from "node:assert/strict";
import { createStickyPrompt, findPromptAbove, forgetPrompts, rememberPrompt } from "../extensions/ui/sticky-prompt.ts";

const theme = { fg: (_c: string, t: string) => t, bg: (_c: string, t: string) => t, bold: (t: string) => t };

test("prompts sharing a blank padding line are told apart by their first text line", () => {
  forgetPrompts();
  const pad = "\x1b]133;A\x07\x1b[48m   \x1b[49m";
  rememberPrompt([pad, " first prompt", pad], "first prompt");
  rememberPrompt([pad, " second prompt", pad], "second prompt");
  const lines = [pad, " first prompt", pad, "reply", "reply", pad, " second prompt", pad, "reply", "reply", "reply"];
  assert.equal(findPromptAbove(lines, 0), undefined);
  assert.deepEqual(findPromptAbove(lines, 3), { row: 0, text: "first prompt" });
  assert.deepEqual(findPromptAbove(lines, 5), { row: 0, text: "first prompt" });
  assert.deepEqual(findPromptAbove(lines, 6), { row: 5, text: "second prompt" });
  assert.deepEqual(findPromptAbove(lines, 9), { row: 5, text: "second prompt" });
});

test("sticky header shows the prompt above the viewport and clicking jumps to it", () => {
  forgetPrompts();
  const pad = "\x1b]133;A\x07   ";
  rememberPrompt([pad, " one"], "8 jam kelar ga nih?\nsecond line");
  rememberPrompt([pad, " two"], "next prompt");
  let reads = 0;
  const lines = new Proxy([pad, " one", "x", "x", pad, " two", ...Array(1000).fill("y")], {
    get(target, key, receiver) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, receiver);
    },
  });
  let overlay: any;
  let options: any;
  const view = { scrollTop: 8, isFollowingEnd: true, scrollTo(row: number) { this.scrollTop = row; } };
  const tui = {
    mode: "fullscreen",
    terminal: { columns: 60, rows: 10 },
    currentLayout: { primaryScrollView: view, root: { children: [{ scrollView: view, rect: { x: 0, y: 0, width: 60, height: 5 }, scrollContentLines: lines }] } },
    showOverlay(component: unknown, opts: unknown) { overlay = component; options = opts; return { hide() {} }; },
    requestRender() {},
  };
  createStickyPrompt(tui as never, theme as never);
  assert.equal(options.visible(60, 10), false);
  view.isFollowingEnd = false;
  view.scrollTop = lines.length - 5;
  assert.equal(options.visible(60, 10), false);
  assert.deepEqual(overlay.render(60), []);
  assert.equal(overlay.handleMouse({ type: "click", button: "left" }), undefined);
  view.scrollTop--;
  assert.equal(options.visible(60, 10), true);
  view.scrollTop = 950;
  assert.equal(options.visible(60, 10), true);
  reads = 0;
  view.scrollTop -= 3;
  assert.equal(options.visible(60, 10), true);
  view.scrollTop += 6;
  assert.equal(options.visible(60, 10), true);
  assert.ok(reads < 30, `nearby scrolls read ${reads} rows`);
  const shown = overlay.render(60).map((line: string) => stripVTControlCharacters(line));
  assert.equal(shown.length, 1);
  assert.match(shown[0], /^ ❯ next prompt +↑ click to jump $/);
  assert.equal(shown[0].length, 60);
  assert.equal(options.visible(60, 10), true);

  assert.equal(overlay.handleMouse({ type: "wheel", button: "left" }), undefined);
  assert.deepEqual(overlay.handleMouse({ type: "click", button: "left" }), { handled: true });
  assert.equal(view.scrollTop, 4);
  assert.match(stripVTControlCharacters(overlay.render(60)[0]), /^ ❯ 8 jam kelar ga nih\? +↑ click to jump $/);

  overlay.handleMouse({ type: "click", button: "left" });
  assert.equal(view.scrollTop, 0);
  assert.deepEqual(overlay.render(60), []);
  assert.equal(options.visible(60, 10), false);

  tui.mode = "regular";
  view.scrollTop = 8;
  assert.deepEqual(overlay.render(60), []);
});

test("sticky header stays hidden when Pi lacks a usable scroll target", () => {
  forgetPrompts();
  rememberPrompt(["hello"], "hello");
  const view = { scrollTop: 1, isFollowingEnd: false };
  const tui = {
    mode: "fullscreen",
    terminal: { columns: 60 },
    currentLayout: { primaryScrollView: view, root: { scrollView: view, rect: { x: 0, y: 0, width: 60, height: 1 }, scrollContentLines: ["hello", "a", "b"] } },
    showOverlay(_: unknown, options: any) {
      assert.equal(options.visible(60), false);
      return { hide() {} };
    },
  };
  createStickyPrompt(tui as never, theme as never)();
});

test("prompt keys ignore zones, colours, padding and the chevron", async () => {
  const { promptKey } = await import("../extensions/ui/sticky-prompt.ts");
  assert.equal(promptKey("\x1b]133;A\x07\x1b[44m ❯ \x1b[37mhello there  \x1b[49m"), "hello there");
  forgetPrompts();
  rememberPrompt(["\x1b]133;A\x07\x1b[44m ❯ hi\x1b[49m"], "hi");
  assert.deepEqual(findPromptAbove(["\x1b[44m ❯ hi\x1b[49m", "reply", "reply"], 2), { row: 0, text: "hi" });
});
