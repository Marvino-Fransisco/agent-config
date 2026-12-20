import assert from "node:assert/strict";
import { test } from "node:test";
import { ScrollView, TuiAltScreen, VStack, type Terminal } from "@earendil-works/pi-tui";
import { alignChat } from "../extensions/ui/chat-layout.ts";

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
