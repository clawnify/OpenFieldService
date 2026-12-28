import { test } from "node:test";
import assert from "node:assert/strict";
import { createSign, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ts = require("typescript");
const source = readFileSync(new URL("../src/server/auth.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } }).outputText;
const auth = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

function derLength(length) {
  if (length < 128) return Buffer.from([length]);
  let hex = length.toString(16);
  if (hex.length % 2) hex = `0${hex}`;
  const bytes = Buffer.from(hex, "hex");
  return Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes]);
}
function der(tag, content) { return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]); }

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const spki = publicKey.export({ type: "spki", format: "der" });
const certDer = der(0x30, der(0x30, Buffer.concat([
  der(0x02, Buffer.from([1])), der(0x30, Buffer.alloc(0)), der(0x30, Buffer.alloc(0)),
  der(0x30, Buffer.alloc(0)), der(0x30, Buffer.alloc(0)), spki,
])));
const certificate = `-----BEGIN CERTIFICATE-----\n${certDer.toString("base64")}\n-----END CERTIFICATE-----`;
const issuer = `https://ahli-test-${Date.now()}.cloudflareaccess.com`;
const audience = "ahli-test-audience";
const bindings = {
  AHLI_ACCESS_ISSUER: issuer,
  AHLI_ACCESS_AUDIENCE: audience,
  AHLI_ADMIN_EMAIL: "admin@ahli.test",
  AHLI_OPERATIONS_EMAIL: "operations@ahli.test",
};
const now = Math.floor(Date.now() / 1000);
const fetchCertificates = async (url) => {
  assert.equal(url, `${issuer}/cdn-cgi/access/certs`);
  return new Response(JSON.stringify({ public_certs: [{ kid: "test-key", cert: certificate }] }), {
    headers: { "content-type": "application/json" },
  });
};
function token(overrides = {}) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-key" })).toString("base64url");
  const claims = Buffer.from(JSON.stringify({
    iss: issuer, aud: audience, exp: now + 300, nbf: now - 5, iat: now - 5,
    email: "admin@ahli.test", ...overrides,
  })).toString("base64url");
  const signingInput = `${header}.${claims}`;
  const signer = createSign("RSA-SHA256");
  signer.update(signingInput);
  signer.end();
  return `${signingInput}.${signer.sign(privateKey).toString("base64url")}`;
}
function request(jwt, extraHeaders = {}) {
  const headers = new Headers(extraHeaders);
  if (jwt) headers.set("Cf-Access-Jwt-Assertion", jwt);
  return new Request("https://ahli.test/api/auth/me", { headers });
}

test("Cloudflare Access JWT is verified before role assignment", async () => {
  const result = await auth.authenticateAccessRequest(request(token()), bindings, fetchCertificates, now);
  assert.deepEqual(result, { ok: true, identity: { email: "admin@ahli.test", role: "Admin" } });
  const operations = await auth.authenticateAccessRequest(request(token({ email: "Operations@AHLI.test" })), bindings, fetchCertificates, now);
  assert.deepEqual(operations, { ok: true, identity: { email: "operations@ahli.test", role: "Operations" } });
});

test("missing, malformed, untrusted, expired, and inactive assertions are rejected", async () => {
  assert.equal((await auth.authenticateAccessRequest(request(null, { "Cf-Access-Authenticated-User-Email": "admin@ahli.test" }), bindings, fetchCertificates, now)).status, 401);
  assert.equal((await auth.authenticateAccessRequest(request("not-a-jwt"), bindings, fetchCertificates, now)).status, 401);
  assert.equal((await auth.authenticateAccessRequest(request(token({ iss: "https://attacker.example" })), bindings, fetchCertificates, now)).status, 401);
  assert.equal((await auth.authenticateAccessRequest(request(token({ aud: "wrong-audience" })), bindings, fetchCertificates, now)).status, 401);
  assert.equal((await auth.authenticateAccessRequest(request(token({ exp: now })), bindings, fetchCertificates, now)).status, 401);
  assert.equal((await auth.authenticateAccessRequest(request(token({ nbf: now + 30 })), bindings, fetchCertificates, now)).status, 401);
  const pieces = token().split(".");
  pieces[1] = Buffer.from(JSON.stringify({ iss: issuer, aud: audience, exp: now + 300, email: "admin@ahli.test" })).toString("base64url");
  assert.equal((await auth.authenticateAccessRequest(request(pieces.join(".")), bindings, fetchCertificates, now)).status, 401);
  assert.equal((await auth.authenticateAccessRequest(request(token({ email: "other@ahli.test" })), bindings, fetchCertificates, now)).status, 403);
  assert.equal((await auth.authenticateAccessRequest(request(token()), {}, fetchCertificates, now)).status, 503);
});

test("Operations is rejected for Admin-only actions at the server authorization boundary", async () => {
  const operationsRequest = request(token({ email: "operations@ahli.test" }));
  const result = await auth.requireAccessRole(operationsRequest, bindings, ["Admin"], fetchCertificates, now);
  assert.deepEqual(result, { ok: false, status: 403, error: "This AHLI role is not allowed to perform this action" });
  const allowed = await auth.requireAccessRole(operationsRequest, bindings, ["Admin", "Operations"], fetchCertificates, now);
  assert.deepEqual(allowed, { ok: true, identity: { email: "operations@ahli.test", role: "Operations" } });
});

test("local development sessions are signed, loopback-only, and disabled on production hosts", async () => {
  const localBindings = { AHLI_LOCAL_AUTH_ENABLED: "true", AHLI_LOCAL_AUTH_SECRET: "local-only-signing-key-with-at-least-32-bytes" };
  const localRequest = new Request("http://localhost:8787/api/auth/me");
  // Wrangler/Miniflare supplies synthetic cf metadata even for local requests.
  Object.defineProperty(localRequest, "cf", { value: { colo: "DOH" } });
  assert.equal(auth.isLocalDevelopmentRequest(localRequest, localBindings), true);
  assert.equal((await auth.authenticateAccessRequest(localRequest, localBindings, fetchCertificates, now)).status, 401);
  assert.match((await auth.authenticateAccessRequest(localRequest, localBindings, fetchCertificates, now)).error, /Choose a local development account/);
  assert.equal(auth.isLocalDevelopmentRequest(localRequest, { ...localBindings, AHLI_LOCAL_AUTH_ENABLED: "1" }), false);
  assert.equal(auth.isLocalDevelopmentRequest(localRequest, { ...localBindings, AHLI_LOCAL_AUTH_SECRET: "too-short" }), false);
  const adminSession = await auth.createLocalAuthSession(localRequest, localBindings, "Admin", now);
  assert.ok(adminSession);
  const adminRequest = new Request(localRequest.url, { headers: { Cookie: `ahli_local_session=${adminSession}` } });
  assert.deepEqual(await auth.authenticateAccessRequest(adminRequest, localBindings, fetchCertificates, now), {
    ok: true, identity: { email: "admin@local.ahli", role: "Admin" },
  });
  assert.equal((await auth.authenticateAccessRequest(adminRequest, localBindings, fetchCertificates, now + 8 * 60 * 60)).status, 401);

  const operationsSession = await auth.createLocalAuthSession(localRequest, localBindings, "Operations", now);
  const operationsRequest = new Request(localRequest.url, { headers: { Cookie: `ahli_local_session=${operationsSession}` } });
  assert.deepEqual(await auth.requireAccessRole(operationsRequest, localBindings, ["Admin", "Operations"], fetchCertificates, now), {
    ok: true, identity: { email: "operations@local.ahli", role: "Operations" },
  });
  assert.equal((await auth.requireAccessRole(operationsRequest, localBindings, ["Admin"], fetchCertificates, now)).status, 403);

  const [sessionPayload, sessionSignature] = adminSession.split(".");
  const alteredSignature = `${sessionSignature[0] === "A" ? "B" : "A"}${sessionSignature.slice(1)}`;
  const forgedRequest = new Request(localRequest.url, { headers: { Cookie: `ahli_local_session=${sessionPayload}.${alteredSignature}` } });
  assert.equal((await auth.authenticateAccessRequest(forgedRequest, localBindings, fetchCertificates, now)).ok, false);
  const productionRequest = new Request("https://ahli.example.com/api/auth/me", { headers: { Cookie: `ahli_local_session=${adminSession}` } });
  Object.defineProperty(productionRequest, "cf", { value: { colo: "DOH" } });
  assert.equal(auth.isLocalDevelopmentRequest(productionRequest, localBindings), false);
  assert.notEqual((await auth.authenticateAccessRequest(productionRequest, localBindings, fetchCertificates, now)).ok, true);
  assert.notEqual(await auth.createLocalAuthSession(productionRequest, localBindings, "Admin", now), adminSession);
});
