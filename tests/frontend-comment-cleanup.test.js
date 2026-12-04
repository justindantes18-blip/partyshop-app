const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const root = path.resolve(__dirname, "..", "public");

function filesUnder(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "vendor" ? [] : filesUnder(target);
    return entry.isFile() ? [target] : [];
  });
}

test("browser-delivered application sources contain no development comments", () => {
  const files = filesUnder(root).filter(file => !path.basename(file).includes(".min."));

  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const extension = path.extname(file).toLowerCase();

    if (extension === ".html") assert.doesNotMatch(source, /<!--/);
    if (extension === ".css") assert.doesNotMatch(source, /\/\*/);
    if (extension === ".js") {
      assert.doesNotMatch(source, /^\s*\/\//m);
      assert.doesNotMatch(source, /\/\*(?:\s|[A-Za-z])/);
      assert.doesNotMatch(source, /\/\/\s+[A-Za-z]/);
    }
  }
});

test("third-party attribution remains and public sources contain no credential-shaped values", () => {
  const vendor = fs.readFileSync(
    path.join(root, "vendor", "simplewebauthn", "index.umd.min.js"),
    "utf8"
  );
  assert.match(vendor, /^\/\* \[@simplewebauthn\/browser@13\.3\.0\] \*\//);

  const publicSource = filesUnder(root)
    .map(file => fs.readFileSync(file, "utf8"))
    .join("\n");
  assert.doesNotMatch(publicSource, /sk-[A-Za-z0-9_-]{16,}/);
  assert.doesNotMatch(publicSource, /AIza[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(publicSource, /AKIA[0-9A-Z]{16}/);
  assert.doesNotMatch(publicSource, /(?:DB_PASSWORD|DATABASE_PASSWORD|SESSION_SECRET)\s*[:=]/i);
  assert.doesNotMatch(publicSource, /Bearer\s+[A-Za-z0-9._-]{20,}/i);
});
