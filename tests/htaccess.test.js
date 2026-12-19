import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const htaccess = fs.readFileSync(path.join(root, "public/.htaccess"), "utf8");
const rules = htaccess.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));

// Hostinger serves dist/ as static files. The build renames index.html to app.html (postbuild-shell.mjs),
// so without public/.htaccess "/" is a 403 and refreshing an app route is a 404.
describe("Hostinger .htaccess (public/.htaccess)", () => {
  it("makes app.html the directory index, so / does not 403", () => {
    expect(rules).toContain("DirectoryIndex app.html index.html");
  });
  it("never rewrites /api/ or /assets/ (same exclusion as vercel.json), and does so before the catch-all", () => {
    const skip = rules.indexOf("RewriteRule ^(api|assets)/ - [L]");
    const catchAll = rules.indexOf("RewriteRule ^ /app.html [L]");
    expect(skip).toBeGreaterThan(-1);
    expect(catchAll).toBeGreaterThan(skip);
  });
  it("serves real files and folders as they are, then falls back to app.html", () => {
    const fileCond = rules.indexOf("RewriteCond %{REQUEST_FILENAME} -f [OR]");
    expect(fileCond).toBeGreaterThan(-1);
    expect(rules[fileCond + 1]).toBe("RewriteCond %{REQUEST_FILENAME} -d");
    expect(rules[fileCond + 2]).toBe("RewriteRule ^ - [L]");
    expect(rules.indexOf("RewriteRule ^ /app.html [L]")).toBeGreaterThan(fileCond);
  });
  it("targets the same shell file that the build produces", () => {
    const post = fs.readFileSync(path.join(root, "scripts/postbuild-shell.mjs"), "utf8");
    expect(post).toContain('"app.html"');
  });
});
