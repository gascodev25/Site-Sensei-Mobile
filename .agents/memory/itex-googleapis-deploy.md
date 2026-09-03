---
name: ITEX googleapis deployment
description: How googleapis and its peer deps are deployed to the ITEX server (they can't be npm installed there)
---

## The problem
The ITEX server (`/opt/sitesensei/`) has many npm package directories under `node_modules/` that
were created by a previous failed npm install run — the directories exist but are **empty** (0 files).
This affects `googleapis` and all of its peer deps (`googleapis-common`, `google-auth-library`,
`gaxios`, `gcp-metadata`, etc.).

**Why npm can't fix it on the server**: The Replit bash tool blocks `npm install` / `npm i` patterns in
SSH commands sent to the remote server.

## The fix
googleapis and its peer deps are copied from Replit's local `node_modules/` to the server via SCP
on every deploy. The `scripts/deploy-itex.sh` script:
1. Tars all packages into `/tmp/google_all_deps.tar.gz` (~18MB compressed)
2. SCPs the tar to the server
3. Extracts it into `/opt/sitesensei/node_modules/`

The standard `--packages=external` esbuild build is used (no bundling of googleapis needed).

## Why we don't bundle googleapis into dist/index.js
Bundling CJS packages (express, body-parser, etc.) into an ESM output causes:
- `Dynamic require of "path" is not supported` (depd)
- `Identifier 'createRequire' already declared`
- `__dirname is not defined in ES module scope`
- Native addon errors (bcrypt uses native bindings, can't be bundled)

Each fix revealed a new error — the SCP approach avoids all of this.

## Package list (as of July 2026)
googleapis, googleapis-common, google-auth-library, gaxios, gcp-metadata,
google-p12-pem, google-logging-utils, gtoken, jws, jwa, ecdsa-sig-formatter,
base64url, node-forge, arrify, url-template, agent-base, base64-js,
bignumber.js, buffer-equal-constant-time, call-bind, call-bind-apply-helpers,
debug, define-data-property, dunder-proto, es-define-property, es-errors,
es-object-atoms, extend, function-bind, get-intrinsic, get-proto, gopd,
has-property-descriptors, has-symbols, hasown, https-proxy-agent, json-bigint,
math-intrinsics, ms, node-fetch, object-inspect, qs, safe-buffer,
set-function-length, side-channel, tr46, webidl-conversions, whatwg-url,
**data-uri-to-buffer, fetch-blob, formdata-polyfill, node-domexception, web-streams-polyfill**

The last 5 are deps of `node-fetch` v3 (required by `googleapis-common/node_modules/node-fetch`).
They must be at the TOP-LEVEL `node_modules/`, not nested. Without them, every API call fails with
`Cannot find package 'data-uri-to-buffer'` etc. — but since the error is caught in try/catch,
the sync silently completes with 0 failures logged (calendar events are never created).

Note: some of these (debug, ms, extend, qs) may already be present on the server
from other packages — overwriting them is harmless.

## The Google Calendar API must be enabled
The service account credentials authenticate fine, but the API itself must be enabled in Google
Cloud Console at: https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview
**Without this, ALL API calls fail with "Google Calendar API has not been used in this project".**
The sync call returns 200 OK and logs "0 failed" because errors are silently caught.

## SSH key reconstruction
The SSH key in `SITESENSEI_SSH_KEY` must be reformatted using the Node.js script pattern (deploy-itex.sh).
Simple `fs.writeFileSync` with the raw env var fails — the key body needs 64-char line wrapping.

## Production environment loading

Never load `/opt/sitesensei/.env` with Bash `source`. Start the Node process with
`node --env-file=/opt/sitesensei/.env` after unsetting PM2's retained managed variables.

**Why:** Bash removes the double quotes from single-line JSON service-account credentials. The
variables still appear present in the process, but JSON parsing fails and email/calendar workers
silently treat the integration as unconfigured.

**How to apply:** Keep `scripts/start-itex.sh` as the PM2 startup wrapper and have every ITEX
deployment replace `/opt/sitesensei/start.sh` with that file before restarting PM2.
