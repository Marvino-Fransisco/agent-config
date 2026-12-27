import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { CombinedAutocompleteProvider, type AutocompleteProvider, type SlashCommand } from "@earendil-works/pi-tui";
import { localPath } from "./files.ts";

async function allowedPath(root: string, path: string | undefined): Promise<boolean> {
  if (!path || /(?:^|\/)\.|\p{Cc}/u.test(path)) return false;
  const actual = await localPath(root, path).catch(() => undefined);
  return actual === resolve(root, path);
}

export function tutorAutocomplete(root: string, commands: SlashCommand[], onError: (error: unknown) => void): AutocompleteProvider {
  const fd = join(getAgentDir(), "bin", process.platform === "win32" ? "fd.exe" : "fd");
  const native = new CombinedAutocompleteProvider(commands, root, existsSync(fd) ? fd : "fd");
  return {
    async getSuggestions(lines, cursorLine, cursorCol, options) {
      const text = (lines[cursorLine] ?? "").slice(0, cursorCol);
      if (cursorLine === 0 && /^\/\S*$/.test(text)) {
        return native.getSuggestions(lines, cursorLine, cursorCol, { ...options, force: false });
      }
      const query = text.match(/(?:^|\s)@(?:"([^"]*)|([^\s"]*))$/);
      if (!query) return null;
      const path = query[1] ?? query[2];
      if (/^(?:~|\/)|(?:^|\/)\./.test(path)) return null;
      const directory = path.slice(0, path.lastIndexOf("/") + 1);
      if (directory && !await allowedPath(root, directory)) return null;
      try {
        const result = await native.getSuggestions(lines, cursorLine, cursorCol, options);
        if (!result || !result.prefix.startsWith("@") || options.signal.aborted) return null;
        const allowed = await Promise.all(result.items.map(({ description }) => allowedPath(root, description)));
        const items = result.items.filter((_, i) => allowed[i]).map(item => ({ ...item, trigger: undefined }));
        return items.length && !options.signal.aborted ? { ...result, items } : null;
      } catch (error) {
        if (!options.signal.aborted) onError(error);
        return null;
      }
    },
    applyCompletion: native.applyCompletion.bind(native),
    shouldTriggerFileCompletion: native.shouldTriggerFileCompletion.bind(native),
  };
}
