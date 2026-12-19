import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const SITE = "https://universallearningplatform.com";

describe("SEO: live domain, sitemap, robots", () => {
  const html = read("index.html");
  it("link-preview tags use the live domain, not the old Vercel address", () => {
    expect(html).not.toContain("vercel.app");
    expect(html).toContain(`property="og:url" content="${SITE}/"`);
    expect(html).toContain(`property="og:image" content="${SITE}/icon-512.png"`);
    expect(html).toContain(`name="twitter:image" content="${SITE}/icon-512.png"`);
  });
  it("the shared app shell has no fixed canonical (it would mark every route as a copy of /)", () => {
    const markup = html.replace(/<!--[\s\S]*?-->/g, ""); // the explanatory comment names the tag
    expect(markup).not.toMatch(/<link[^>]+rel="canonical"/);
  });
  const sitemap = read("public/sitemap.xml");
  const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  it("sitemap lists the public pages on the live domain", () => {
    expect(sitemap).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
    expect(urls).toEqual([`${SITE}/`, `${SITE}/test-series`, `${SITE}/privacy`, `${SITE}/terms`]);
  });
  it("robots.txt points at the sitemap, and the sitemap has no URL robots.txt blocks", () => {
    const robots = read("public/robots.txt");
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    const disallowed = [...robots.matchAll(/^Disallow:\s*(\S+)/gm)].map((m) => m[1]);
    for (const u of urls) {
      const p = new URL(u).pathname;
      expect(disallowed.some((d) => p.startsWith(d)), `${p} is blocked by robots.txt`).toBe(false);
    }
  });
});
