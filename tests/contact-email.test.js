import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const EMAIL = "universallearning608@gmail.com";
const OLD = "support@universallearning.app";

// Every place the public site shows or links the contact address.
const FILES = [
  "src/public/components/SiteFooter.jsx",
  "src/public/components/landing/FaqSection.jsx",
  "src/auth/pages/legal/LegalPageLayout.jsx",
  "src/portals/student/pages/PaymentResult.jsx",
];

describe("contact email", () => {
  for (const f of FILES) {
    it(`${f} uses the current contact address`, () => {
      const src = fs.readFileSync(path.join(root, f), "utf8");
      expect(src).toContain(EMAIL);
      expect(src).not.toContain(OLD);
    });
  }
  it("the old address is gone from everything the app ships (src, api, index.html, public)", () => {
    const hits = [];
    const walk = (dir) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(jsx?|html|xml|txt)$/.test(e.name) && !e.name.includes("backup") && fs.readFileSync(p, "utf8").includes(OLD)) hits.push(path.relative(root, p));
      }
    };
    for (const d of ["src", "api", "public"]) walk(path.join(root, d));
    if (fs.readFileSync(path.join(root, "index.html"), "utf8").includes(OLD)) hits.push("index.html");
    expect(hits).toEqual([]);
  });
});
