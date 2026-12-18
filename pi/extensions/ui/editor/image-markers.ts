import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, isAbsolute } from "node:path";

export const IMAGE_MARKER = /\[image #(\d+)\]/g;

const MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};

type ImageContent = { type: "image"; data: string; mimeType: string };

function unquote(value: string) {
  const trimmed = value.trim();
  const quoted = /^(['"])(.*)\1$/.exec(trimmed);
  const path = quoted ? quoted[2] : trimmed.replace(/\\(.)/g, "$1");
  return path.startsWith("~/") ? homedir() + path.slice(1) : path;
}

function imagePath(value: string) {
  const path = unquote(value);
  if (!isAbsolute(path) || !MIME_TYPES[extname(path).toLowerCase()]) return;
  try {
    return existsSync(path) && statSync(path).isFile() ? path : undefined;
  } catch {
    return undefined;
  }
}

export function imagePaths(text: string) {
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return;
  const paths = lines.map(imagePath);
  return paths.every((path): path is string => path !== undefined) ? paths : undefined;
}

export function markerAt(line: string, col: number) {
  for (const match of line.matchAll(IMAGE_MARKER)) {
    if (col > match.index && col <= match.index + match[0].length) return Number(match[1]);
  }
}

export function createImageMarkers(onAdd?: (path: string) => void) {
  const paths = new Map<number, string>();
  return {
    pathOf(id: number) {
      return paths.get(id);
    },
    markers(inserted: string, draft: string) {
      const found = imagePaths(inserted);
      if (!found) return;
      let next = Math.max(0, ...[...draft.matchAll(IMAGE_MARKER)].map((match) => Number(match[1])));
      return found.map((path) => {
        next += 1;
        paths.set(next, path);
        onAdd?.(path);
        return `[image #${next}]`;
      }).join(" ");
    },
    async attach(text: string): Promise<ImageContent[]> {
      const seen = new Set<number>();
      const images: ImageContent[] = [];
      for (const match of text.matchAll(IMAGE_MARKER)) {
        const id = Number(match[1]);
        const path = paths.get(id);
        if (!path || seen.has(id)) continue;
        seen.add(id);
        try {
          images.push({ type: "image", data: (await readFile(path)).toString("base64"), mimeType: MIME_TYPES[extname(path).toLowerCase()] });
        } catch {
          continue;
        }
      }
      return images;
    },
  };
}

export type ImageMarkers = ReturnType<typeof createImageMarkers>;
