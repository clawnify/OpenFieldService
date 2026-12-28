export type AhliRole = "Admin" | "Operations";

export interface AccessBindings {
  AHLI_ACCESS_ISSUER?: string;
  AHLI_ACCESS_AUDIENCE?: string;
  AHLI_ADMIN_EMAIL?: string;
  AHLI_OPERATIONS_EMAIL?: string;
  AHLI_LOCAL_AUTH_ENABLED?: string;
  AHLI_LOCAL_AUTH_SECRET?: string;
}

export interface AccessIdentity {
  email: string;
  role: AhliRole;
}

export type AuthenticationResult =
  | { ok: true; identity: AccessIdentity }
  | { ok: false; status: 401 | 403 | 503; error: string };

type JwtClaims = { iss?: unknown; aud?: unknown; exp?: unknown; nbf?: unknown; iat?: unknown; email?: unknown };
type AccessCert = { kid?: unknown; cert?: unknown };
type AccessCertResponse = { public_certs?: AccessCert[] };

const CERT_CACHE_MS = 5 * 60 * 1000;
const certCache = new Map<string, { expiresAt: number; certs: AccessCert[] }>();
const LOCAL_SESSION_COOKIE = "ahli_local_session";
const LOCAL_SESSION_SECONDS = 8 * 60 * 60;

function decodeBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function decodeJsonSegment<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(value))) as T;
}

function ownedArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return Uint8Array.from(bytes).buffer as ArrayBuffer;
}

function readDerElement(bytes: Uint8Array, offset: number): { tag: number; start: number; contentStart: number; end: number } {
  if (offset + 2 > bytes.length) throw new Error("Invalid DER certificate");
  const tag = bytes[offset];
  let length = bytes[offset + 1];
  let contentStart = offset + 2;
  if (length & 0x80) {
    const lengthBytes = length & 0x7f;
    if (!lengthBytes || lengthBytes > 4 || contentStart + lengthBytes > bytes.length) throw new Error("Invalid DER length");
    length = 0;
    for (let i = 0; i < lengthBytes; i++) length = length * 256 + bytes[contentStart + i];
    contentStart += lengthBytes;
  }
  const end = contentStart + length;
  if (end > bytes.length) throw new Error("DER element exceeds certificate");
  return { tag, start: offset, contentStart, end };
}

function certificateSpki(pem: string): Uint8Array {
  const encoded = pem.replace(/-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s/g, "");
  const binary = atob(encoded);
  const der = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  const certificate = readDerElement(der, 0);
  const tbs = readDerElement(der, certificate.contentStart);
  if (certificate.tag !== 0x30 || tbs.tag !== 0x30) throw new Error("Invalid Access certificate");
  let offset = tbs.contentStart;
  let element = readDerElement(der, offset);
  if (element.tag === 0xa0) {
    offset = element.end;
    element = readDerElement(der, offset);
  }
  // TBSCertificate: serial, signature, issuer, validity, subject, SubjectPublicKeyInfo.
  for (let i = 0; i < 5; i++) {
    offset = element.end;
    element = readDerElement(der, offset);
  }
  if (element.tag !== 0x30) throw new Error("Access certificate has no public key");
  return der.slice(element.start, element.end);
}

function normalizedEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  return email && email.length <= 254 ? email : null;
}

function localRoleEmail(role: AhliRole): string {
  return role === "Admin" ? "admin@local.ahli" : "operations@local.ahli";
}

/**
 * A deployment variable by itself can never enable this path on a Cloudflare Worker
 * request: its URL hostname must also be a loopback host. Wrangler/Miniflare adds a
 * synthetic Request.cf object locally, so that property is not a valid dev-mode test.
 */
export function isLocalDevelopmentRequest(request: Request, bindings: AccessBindings): boolean {
  const url = new URL(request.url);
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]" || url.hostname === "::1";
  return bindings.AHLI_LOCAL_AUTH_ENABLED === "true"
    && typeof bindings.AHLI_LOCAL_AUTH_SECRET === "string"
    && bindings.AHLI_LOCAL_AUTH_SECRET.length >= 32
    && loopback;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function localSessionKey(secret: string, usage: KeyUsage[]): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, usage);
}

export async function createLocalAuthSession(request: Request, bindings: AccessBindings, role: AhliRole, nowSeconds = Math.floor(Date.now() / 1000)): Promise<string | null> {
  if (!isLocalDevelopmentRequest(request, bindings)) return null;
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ role, email: localRoleEmail(role), exp: nowSeconds + LOCAL_SESSION_SECONDS })));
  const key = await localSessionKey(bindings.AHLI_LOCAL_AUTH_SECRET!, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return `${payload}.${base64UrlEncode(signature)}`;
}

function cookieValue(request: Request, name: string): string | null {
  const cookies = request.headers.get("Cookie")?.split(";") ?? [];
  for (const cookie of cookies) {
    const separator = cookie.indexOf("=");
    if (separator < 0 || cookie.slice(0, separator).trim() !== name) continue;
    return cookie.slice(separator + 1).trim();
  }
  return null;
}

async function authenticateLocalSession(request: Request, bindings: AccessBindings, nowSeconds: number): Promise<AuthenticationResult | null> {
  if (!isLocalDevelopmentRequest(request, bindings)) return null;
  const token = cookieValue(request, LOCAL_SESSION_COOKIE);
  if (!token) return null;
  try {
    const parts = token.split(".");
    if (parts.length !== 2 || token.length > 2048) return null;
    const claims = decodeJsonSegment<{ role?: unknown; email?: unknown; exp?: unknown }>(parts[0]);
    if ((claims.role !== "Admin" && claims.role !== "Operations") || claims.email !== localRoleEmail(claims.role) || typeof claims.exp !== "number" || nowSeconds >= claims.exp) return null;
    const key = await localSessionKey(bindings.AHLI_LOCAL_AUTH_SECRET!, ["verify"]);
    const verified = await crypto.subtle.verify("HMAC", key, ownedArrayBuffer(decodeBase64Url(parts[1])), ownedArrayBuffer(new TextEncoder().encode(parts[0])));
    if (!verified) return null;
    return { ok: true, identity: { email: claims.email, role: claims.role } };
  } catch {
    return null;
  }
}

export function localAuthCookie(token: string, maxAge = LOCAL_SESSION_SECONDS): string {
  return `${LOCAL_SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

function accessIssuer(bindings: AccessBindings): string | null {
  if (!bindings.AHLI_ACCESS_ISSUER) return null;
  try {
    const url = new URL(bindings.AHLI_ACCESS_ISSUER);
    if (url.protocol !== "https:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

async function accessCerts(issuer: string, fetcher: typeof fetch): Promise<AccessCert[]> {
  const cached = certCache.get(issuer);
  if (cached && cached.expiresAt > Date.now()) return cached.certs;
  const response = await fetcher(`${issuer}/cdn-cgi/access/certs`, { headers: { accept: "application/json" } });
  if (!response.ok) throw new Error("Cloudflare Access certificates unavailable");
  const payload = await response.json() as AccessCertResponse;
  if (!Array.isArray(payload.public_certs)) throw new Error("Invalid Cloudflare Access certificate response");
  certCache.set(issuer, { certs: payload.public_certs, expiresAt: Date.now() + CERT_CACHE_MS });
  return payload.public_certs;
}

async function verifyAccessJwt(token: string, issuer: string, audience: string, fetcher: typeof fetch, nowSeconds: number): Promise<JwtClaims> {
  const parts = token.split(".");
  if (parts.length !== 3 || token.length > 16_384) throw new Error("Malformed Access JWT");
  const header = decodeJsonSegment<{ alg?: unknown; kid?: unknown }>(parts[0]);
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) throw new Error("Unsupported Access JWT signature");
  const certs = await accessCerts(issuer, fetcher);
  const certificate = certs.find((item) => item.kid === header.kid && typeof item.cert === "string");
  if (!certificate || typeof certificate.cert !== "string") throw new Error("Unknown Access JWT signing key");
  const key = await crypto.subtle.importKey("spki", ownedArrayBuffer(certificateSpki(certificate.cert)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    ownedArrayBuffer(decodeBase64Url(parts[2])),
    ownedArrayBuffer(new TextEncoder().encode(`${parts[0]}.${parts[1]}`)),
  );
  if (!valid) throw new Error("Invalid Access JWT signature");
  const claims = decodeJsonSegment<JwtClaims>(parts[1]);
  if (claims.iss !== issuer) throw new Error("Invalid Access JWT issuer");
  const audiences = typeof claims.aud === "string" ? [claims.aud] : Array.isArray(claims.aud) ? claims.aud : [];
  if (!audiences.includes(audience)) throw new Error("Invalid Access JWT audience");
  if (typeof claims.exp !== "number" || !Number.isFinite(claims.exp) || nowSeconds >= claims.exp) throw new Error("Expired Access JWT");
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || nowSeconds < claims.nbf)) throw new Error("Access JWT is not active yet");
  if (claims.iat !== undefined && (typeof claims.iat !== "number" || claims.iat > nowSeconds + 60)) throw new Error("Invalid Access JWT issue time");
  return claims;
}

export async function authenticateAccessRequest(
  request: Request,
  bindings: AccessBindings,
  fetcher: typeof fetch = fetch,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<AuthenticationResult> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) {
    const local = await authenticateLocalSession(request, bindings, nowSeconds);
    if (local) return local;
    if (isLocalDevelopmentRequest(request, bindings)) {
      return { ok: false, status: 401, error: "Choose a local development account to continue" };
    }
  }
  const issuer = accessIssuer(bindings);
  const audience = bindings.AHLI_ACCESS_AUDIENCE?.trim();
  const adminEmail = normalizedEmail(bindings.AHLI_ADMIN_EMAIL);
  const operationsEmail = normalizedEmail(bindings.AHLI_OPERATIONS_EMAIL);
  if (!issuer || !audience || !adminEmail || !operationsEmail || adminEmail === operationsEmail) {
    return { ok: false, status: 503, error: "Cloudflare Access authentication is not configured on this server" };
  }
  if (!token) return { ok: false, status: 401, error: "A verified Cloudflare Access identity is required" };
  try {
    const claims = await verifyAccessJwt(token, issuer, audience, fetcher, nowSeconds);
    const email = normalizedEmail(claims.email);
    if (!email) return { ok: false, status: 401, error: "Access JWT does not contain a valid email identity" };
    if (email === adminEmail) return { ok: true, identity: { email, role: "Admin" } };
    if (email === operationsEmail) return { ok: true, identity: { email, role: "Operations" } };
    return { ok: false, status: 403, error: "This identity is not assigned an AHLI role" };
  } catch {
    return { ok: false, status: 401, error: "Cloudflare Access identity verification failed" };
  }
}

export async function requireAccessRole(
  request: Request,
  bindings: AccessBindings,
  allowedRoles: readonly AhliRole[],
  fetcher: typeof fetch = fetch,
  nowSeconds?: number,
): Promise<AuthenticationResult> {
  const result = await authenticateAccessRequest(request, bindings, fetcher, nowSeconds);
  if (!result.ok) return result;
  if (!allowedRoles.includes(result.identity.role)) return { ok: false, status: 403, error: "This AHLI role is not allowed to perform this action" };
  return result;
}
