import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("OpenFieldService delegates /service-worker.js and idempotency to @clawnify/app createApp({ offline })", () => {
  const swPath = path.resolve(import.meta.dirname, "../public/service-worker.js");
  assert.equal(fs.existsSync(swPath), false, "Hand-rolled public/service-worker.js should be removed");

  const serverSrc = fs.readFileSync(
    path.resolve(import.meta.dirname, "../src/server/index.ts"),
    "utf8",
  );
  for (const route of [
    "/api/schedule",
    "/api/jobs",
    "/api/jobs/:id",
    "/api/materials",
    "/api/technicians/all",
    "/api/stats",
  ]) {
    assert.ok(serverSrc.includes(`"${route}"`), `Expected offline route allowlist to include ${route}`);
  }
});
