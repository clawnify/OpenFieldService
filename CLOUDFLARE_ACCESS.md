# Cloudflare Access setup for AHLI

AHLI verifies Cloudflare Access JWT assertions in the Worker. A user email header by itself is never treated as authentication.

## Configure Access

1. Create a Cloudflare Access self-hosted application for the AHLI hostname and its API paths. Require Access policy approval for every user who can reach AHLI, including `/api/*`.
2. Record the application's **Application Audience (AUD)** tag and the exact team issuer, normally `https://<team-name>.cloudflareaccess.com`.
3. Assign the two internal identities and set their roles on the Worker:
   - `AHLI_ADMIN_EMAIL`: the Admin account email.
   - `AHLI_OPERATIONS_EMAIL`: the Operations account email.
   The values must be different. Role assignment is case-insensitive and is performed by this server configuration, not by a request header or JWT role claim.
4. Configure the following Worker bindings in the deployment environment:
   - `AHLI_ACCESS_ISSUER`
   - `AHLI_ACCESS_AUDIENCE`
   - `AHLI_ADMIN_EMAIL`
   - `AHLI_OPERATIONS_EMAIL`

The Worker obtains signing certificates from `<AHLI_ACCESS_ISSUER>/cdn-cgi/access/certs` and verifies the JWT signature, `iss`, `aud`, `exp`, `nbf` (when present), and `iat` (when present) before reading its email identity. The certificate issuer is an HTTPS origin. Signing certificates are cached in memory for up to five minutes per Worker isolate.

## Local development with Cloudflare Access

Create an untracked `.dev.vars` file in the project root for a real Access protected environment:

```dotenv
AHLI_ACCESS_ISSUER=https://your-team.cloudflareaccess.com
AHLI_ACCESS_AUDIENCE=your-access-application-aud-tag
AHLI_ADMIN_EMAIL=admin@example.com
AHLI_OPERATIONS_EMAIL=operations@example.com
```

Do not commit `.dev.vars` or use production credentials in local development. Without these bindings, `/api/auth/me` and future protected finance routes fail closed with HTTP 503. With the bindings but without a valid signed `Cf-Access-Jwt-Assertion`, requests fail with HTTP 401. A verified identity not assigned either configured role receives HTTP 403.

## Local development accounts (Wrangler dev only)

For local AHLI testing without an Access login, add these values to the untracked `.dev.vars` file:

```dotenv
AHLI_LOCAL_AUTH_ENABLED=true
AHLI_LOCAL_AUTH_SECRET=replace-with-at-least-32-random-bytes
```

Generate a secret with `openssl rand -hex 32`. Start the project with `pnpm dev`, open `/finance` on the local Wrangler URL, then use the **Admin** and **Operations** buttons in the finance page header to switch accounts. The server issues an eight-hour, HttpOnly, SameSite=Strict signed session cookie and verifies it on every protected API request. There are no local passwords.

The server accepts this mode only when the explicit local flag and signing secret are present and the request hostname is loopback (`localhost`, `127.0.0.1`, or `::1`). Wrangler's local proxy sends API requests to the Worker on `localhost`; a deployed Worker receives its public hostname, so setting the local variables there does not enable local authentication. The role buttons are hidden off loopback, and the server independently enforces the host check. Cloudflare Access JWT verification remains unchanged and takes precedence whenever an Access assertion is provided.

## Production readiness

This repository does not configure or provision a Cloudflare Access application. Before production use, configure Access and the Worker bindings above, then verify the Access policy and real signed requests against the deployed Worker. The implementation alone does not mean production Access is configured or active.
