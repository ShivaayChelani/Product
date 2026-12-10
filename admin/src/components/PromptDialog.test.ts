import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\./.test(e.name)) out.push(p);
  }
  return out;
}

describe("Admin Dashboard dialogs & proxy safety", () => {
  it("uses styled ConfirmDialog and PromptDialog instead of native browser prompt/confirm", () => {
    const files = walk(path.resolve(__dirname, "../app/dashboard"));
    const offenders: string[] = [];
    for (const file of files) {
      const src = fs.readFileSync(file, "utf8");
      if (/window\.(prompt|confirm|alert)\(/.test(src)) {
        offenders.push(path.basename(file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("handles null-body HTTP statuses in the Next.js proxy route", () => {
    const proxySrc = fs.readFileSync(
      path.resolve(__dirname, "../app/api/proxy/[...path]/route.ts"),
      "utf8",
    );
    expect(proxySrc).toMatch(/backendRes\.status === 204/);
    expect(proxySrc).toMatch(/url\.search = request\.nextUrl\.search/);
  });
});
