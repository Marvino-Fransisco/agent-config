// Lets `node --test` load task-memory/index.ts outside Pi:
// Pi's packages are replaced by tests/stubs.mjs; typebox is the real one from the installed Pi release.
import { registerHooks } from "node:module";
process.env.MEMORY_BACKUP ??= "off";
process.env.MEMORY_DATABASE_URL ??= "";
process.env.MEMORY_READER_DATABASE_URL ??= "";
process.env.GEMINI_API_KEY ??= "";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";

const install = `${homedir()}/.pi/agent/install`;
const version = readFileSync(`${install}/current-version`, "utf8").trim();
const anchor = pathToFileURL(`${install}/releases/${version}/_anchor.js`).href;
const stubs = new URL("./stubs.mjs", import.meta.url).href;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@earendil-works/pi-agent-core" ||
        (specifier === "@earendil-works/pi-tui" && /\/(?:task-memory\/ui\/ui\.ts|extension\.test\.ts|image-frame\.ts|image-frame\.test\.ts|image-gallery\.ts|image-gallery\.test\.ts|message-dots\.test\.ts|bash-call\.ts|bash-call\.test\.ts|user-message-images\.ts|marker-preview\.ts|marker-preview\.test\.ts|chat-layout(?:\.test)?\.ts|jobs\/panel\.ts|jobs\.test\.ts)$/.test(context.parentURL ?? "")) ||
        (specifier === "@earendil-works/pi-ai" && context.parentURL?.includes("/extensions/thinking-shortcuts/")) ||
        (specifier === "@earendil-works/pi-tui" && context.parentURL?.includes("/extensions/tutor/") && !context.parentURL.endsWith("/split.ts"))) {
      return next(specifier, { ...context, parentURL: anchor });
    }
    if (context.parentURL?.startsWith(new URL("./node_modules/", anchor).href)) return next(specifier, context);
    if (specifier.startsWith("@earendil-works/")) return { url: stubs, shortCircuit: true };
    if (specifier === "typebox" || specifier.startsWith("typebox/")) return next(specifier, { ...context, parentURL: anchor });
    return next(specifier, context);
  },
});
