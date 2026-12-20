import assert from "node:assert/strict";
import { test } from "node:test";
import { ScrollView, TuiAltScreen, VStack, type Terminal } from "@earendil-works/pi-tui";
import { alignChat } from "../extensions/ui/chat-layout.ts";
import { createStickyPrompt, forgetPrompts, rememberPrompt } from "../extensions/ui/sticky-prompt.ts";

test("dragging below chat with a sticky prompt selects offscreen replies until release", (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  let input!: (data: string) => void;
  const terminal = {
    columns: 80, rows: 12, start(onData: typeof input) { input = onData; },
    stop() {}, hideCursor() {}, showCursor() {}, write() {},
  };
  const tui = new TuiAltScreen(terminal as unknown as Terminal);
  tui.setCopyOnSelect(false);
  const lines = ["question", ...Array.from({ length: 40 }, (_, i) => `reply ${i}`)];
  const view = new ScrollView({ render: () => lines, invalidate() {} }, { follow: "end", primary: true });
  tui.setLayoutRoot(new VStack([
    { component: view, basis: 0, grow: 1, minSize: 1 },
    new VStack([{ render: () => ["status", "editor"], invalidate() {} }]),
  ]));
  const restore = alignChat(tui);
  rememberPrompt(lines, "question");
  const style = (_color: string, text: string) => text;
  const remove = createStickyPrompt(tui, { fg: style, bg: style, bold: (s: string) => s } as never);
  tui.start();
  try {
    tui.requestRender(true);
    tui.renderNow();
    view.scrollTo(5);
    tui.requestRender();
    tui.renderNow();
    assert.match(tui.getScreenLines()[0]!, /click to jump/);
    input("\x1b[<0;1;3M");
    input("\x1b[<32;20;12M");
    assert.ok(tui.hasActiveSelection());
    t.mock.timers.tick(150);
    assert.ok(view.scrollTop > 5);
    input("\x1b[<0;20;12m");
    const top = view.scrollTop;
    t.mock.timers.tick(150);
    assert.equal(view.scrollTop, top);
    const selection = (tui as unknown as { getActiveSelectionText(): string }).getActiveSelectionText();
    assert.equal(selection, lines.slice(7, top + 10).join("\n"));
  } finally {
    remove();
    restore();
    forgetPrompts();
    tui.stop();
  }
});

test("short chats sit above the dock and long chats still scroll", () => {
  const terminal = {
    columns: 80, rows: 12, start() {}, stop() {}, hideCursor() {}, showCursor() {}, write() {},
  };
  const tui = new TuiAltScreen(terminal as unknown as Terminal);
  const lines = ["testing bug nih", "Operation aborted"];
  const view = new ScrollView({ render: () => lines, invalidate() {} }, { follow: "end", primary: true });
  const dock = new VStack([{ render: () => ["status", "editor"], invalidate() {} }]);
  tui.setLayoutRoot(new VStack([
    { component: view, basis: 0, grow: 1, minSize: 1 },
    { component: dock, minSize: 1 },
  ]));
  const restore = alignChat(tui);
  tui.start();
  const screen = () => {
    tui.requestRender(true);
    tui.renderNow();
    return tui.getScreenLines();
  };
  try {
    assert.equal(screen().findIndex(line => line.includes("testing bug nih")), 8);
    terminal.rows = 15;
    assert.match(screen()[12]!, /Operation aborted/);
    lines.push(...Array.from({ length: 20 }, (_, i) => `reply ${i}`));
    assert.match(screen()[12]!, /reply 19/);
    view.scrollTo(0);
    assert.match(screen()[0]!, /testing bug nih/);
    view.scrollToEnd();
    assert.match(screen()[12]!, /reply 19/);
    lines.splice(2);
    assert.match(screen()[12]!, /Operation aborted/);
    restore();
    assert.match(screen()[0]!, /testing bug nih/);
  } finally {
    tui.stop();
  }
});
