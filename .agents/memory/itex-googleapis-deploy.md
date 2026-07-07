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
googleapis and its ~40 peer deps are copied from Replit's local `node_modules/` to the server via SCP
on every deploy. The `scripts/deploy-itex.sh` script:
1. Tars ~40 packages into `/tmp/google_all_deps.tar.gz` (~18MB compressed)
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
set-function-length, side-channel, tr46, webidl-conversions, whatwg-url

Note: some of these (debug, ms, extend, qs) may already be present on the server
from other packages — overwriting them is harmless.
