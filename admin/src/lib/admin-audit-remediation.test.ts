import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { escapeCsvCell, sanitizeCsvCellValue } from "./exportUtils";

describe("admin audit remediation checks", () => {
  it("neutralizes whitespace-prefixed and multiline CSV formula payloads while keeping negative numbers", () => {
    expect(sanitizeCsvCellValue(" =CMD|'/C calc'!A0")).toBe("' =CMD|'/C calc'!A0");
    expect(sanitizeCsvCellValue("\t+SUM(1,2)")).toBe("'\t+SUM(1,2)");
    expect(sanitizeCsvCellValue("safe\n=HYPERLINK(\"http://evil\")")).toBe("safe =HYPERLINK(\"http://evil\")");
    expect(sanitizeCsvCellValue("-45.75")).toBe("-45.75");
    expect(escapeCsvCell("  @SUM(A1)")).toBe("'  @SUM(A1)");
    expect(escapeCsvCell("=1+1,2")).toBe("\"'=1+1,2\"");
  });

  it("uses escapeCsvCell in collaborations CSV export instead of manual raw quoting", () => {
    const file = fs.readFileSync(
      path.resolve(__dirname, "../app/dashboard/collaborations/page.tsx"),
      "utf8",
    );
    expect(file).toContain("escapeCsvCell");
    expect(file).toContain("downloadTextFile");
  });

  it("uses canonical USER / VENDOR / CONTENT_CREATOR values in notifications role selector", () => {
    const file = fs.readFileSync(
      path.resolve(__dirname, "../app/dashboard/notifications/page.tsx"),
      "utf8",
    );
    expect(file).toContain('<option value="USER">');
    expect(file).toContain('<option value="VENDOR">');
    expect(file).toContain('<option value="CONTENT_CREATOR">');
    expect(file).not.toContain('value="TOURIST"');
    expect(file).not.toContain('value="PARTNER"');
    expect(file).not.toContain('value="CREATOR"');
  });
});
