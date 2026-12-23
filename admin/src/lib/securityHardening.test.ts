import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import {
  escapeCsvCell,
  escapeHtml,
  jsonRowsToHtmlTable,
  sanitizeCsvCellValue,
} from "@/lib/exportUtils";
import { buildPlacesCanonicalCsv } from "@/lib/placeImport";
import { POST as proxyPost, GET as proxyGet } from "@/app/api/proxy/[...path]/route";

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    get: (name: string) => (name === "ps_admin_token" ? { value: "admin-jwt" } : undefined),
  })),
}));

describe("Wave 3 admin security hardening", () => {
  it("escapes HTML special characters against stored XSS in reports/tables", () => {
    const payload = `<script>alert("xss")</script>&'test'`;
    const escaped = escapeHtml(payload);
    expect(escaped).not.toContain("<script>");
    expect(escaped).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;&amp;&#39;test&#39;");

    const html = jsonRowsToHtmlTable([{ name: `<img src=x onerror=alert(1)>` }]);
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("neutralizes CSV formula injection while keeping negative numbers numeric", () => {
    expect(sanitizeCsvCellValue("=CMD|'/C calc'!A0")).toBe("'=CMD|'/C calc'!A0");
    expect(sanitizeCsvCellValue("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(sanitizeCsvCellValue("@SUM(1,1)")).toBe("'@SUM(1,1)");
    expect(sanitizeCsvCellValue("-1+1")).toBe("'-1+1");
    expect(sanitizeCsvCellValue("-123.45")).toBe("-123.45");
    expect(escapeCsvCell("=1+1")).toBe("'=1+1");

    const canonicalCsv = buildPlacesCanonicalCsv([
      {
        name: "=HYPERLINK(\"http://evil\",\"Click\")",
        city: "Jabalpur",
        latitude: 23.16,
        longitude: 79.93,
      },
    ]);
    expect(canonicalCsv).toContain("'=HYPERLINK");
  });

  it("blocks path traversal and cross-origin mutations in /api/proxy", async () => {
    const traversalReq = new NextRequest("https://admin.palsafar.in/api/proxy/admin/users");
    const resTraversal = await proxyGet(traversalReq, {
      params: Promise.resolve({ path: ["admin", "..", "..", "internal"] }),
    });
    expect(resTraversal.status).toBe(400);

    const encodedTraversal = await proxyGet(traversalReq, {
      params: Promise.resolve({ path: ["admin", "%2e%2e", "secret"] }),
    });
    expect(encodedTraversal.status).toBe(400);

    const crossOriginPost = new NextRequest("https://admin.palsafar.in/api/proxy/admin/users", {
      method: "POST",
      headers: { origin: "https://evil.example" },
      body: JSON.stringify({ role: "ADMIN" }),
    });
    const resCrossOrigin = await proxyPost(crossOriginPost, {
      params: Promise.resolve({ path: ["admin", "users"] }),
    });
    expect(resCrossOrigin.status).toBe(403);
  });
});
