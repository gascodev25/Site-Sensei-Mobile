#!/bin/bash
# Deploy to ITEX server (sitesensei.gasco.digital)
# Usage: bash scripts/deploy-itex.sh
set -e

echo "=== SiteSensei ITEX Deployment ==="

# Write the Node.js prep script to a temp file to avoid bash/JS quoting conflicts
cat > /tmp/itex_prepare.js << 'NODEJS_EOF'
const fs = require('fs');

const key = process.env.SITESENSEI_SSH_KEY || '';
if (!key) { console.error('ERROR: SITESENSEI_SSH_KEY not set'); process.exit(1); }
const match = key.match(/-----BEGIN ([A-Z ]+)-----([\s\S]+?)-----END \1-----/);
const keyType = match[1];
const body = match[2].replace(/\s+/g, '');
const lines = body.match(/.{1,64}/g).join('\n');
fs.mkdirSync('/home/runner/.ssh', { recursive: true });
fs.writeFileSync(
  '/home/runner/.ssh/itex_key',
  '-----BEGIN ' + keyType + '-----\n' + lines + '\n-----END ' + keyType + '-----\n',
  { mode: 0o600 }
);

const neonUrl = process.env.NEON_DATABASE_URL || '';
const sessionSecret = process.env.SESSION_SECRET || '';
const gcalCreds = process.env.GOOGLE_CALENDAR_CREDENTIALS || '';
const gcalId = process.env.GOOGLE_CALENDAR_ID || '';
if (!neonUrl) { console.error('ERROR: NEON_DATABASE_URL not set'); process.exit(1); }
if (!sessionSecret) { console.error('ERROR: SESSION_SECRET not set'); process.exit(1); }

let envContent = 'NODE_ENV=production\n'
  + 'PORT=3000\n'
  + 'DATABASE_URL=' + neonUrl + '\n'
  + 'SESSION_SECRET=' + sessionSecret + '\n'
  + 'GOOGLE_CALENDAR_SYNC_ENABLED=true\n';

if (gcalCreds) {
  // Re-serialize the JSON to guarantee it is single-line (private_key has literal newlines)
  try {
    const singleLine = JSON.stringify(JSON.parse(gcalCreds));
    envContent += 'GOOGLE_CALENDAR_CREDENTIALS=' + singleLine + '\n';
  } catch (e) {
    // Fallback: collapse any literal newlines inside the value
    envContent += 'GOOGLE_CALENDAR_CREDENTIALS=' + gcalCreds.replace(/\r?\n/g, '\\n') + '\n';
  }
}

if (gcalId) {
  envContent += 'GOOGLE_CALENDAR_ID=' + gcalId + '\n';
}

fs.writeFileSync('/tmp/itex_server_env', envContent, { mode: 0o600 });
console.log('SSH key and env file ready');
NODEJS_EOF

node /tmp/itex_prepare.js
rm -f /tmp/itex_prepare.js

echo "=== Building app ==="
npm run build

echo "=== Packaging googleapis deps ==="
# googleapis and its peer deps are NOT installed on the ITEX server via npm.
# We copy them directly from local node_modules via SCP on every deploy to ensure
# they stay current. The server's other packages (express, pg, etc.) are installed
# via the existing node_modules on the server and are not touched here.
tar -czf /tmp/google_all_deps.tar.gz -C node_modules \
  googleapis googleapis-common google-auth-library gaxios gcp-metadata \
  google-p12-pem google-logging-utils gtoken jws jwa ecdsa-sig-formatter \
  base64url node-forge arrify url-template \
  agent-base base64-js bignumber.js buffer-equal-constant-time \
  call-bind call-bind-apply-helpers debug define-data-property dunder-proto \
  es-define-property es-errors es-object-atoms extend function-bind \
  get-intrinsic get-proto gopd has-property-descriptors has-symbols hasown \
  https-proxy-agent json-bigint math-intrinsics ms node-fetch object-inspect \
  qs safe-buffer set-function-length side-channel tr46 \
  webidl-conversions whatwg-url \
  data-uri-to-buffer fetch-blob formdata-polyfill node-domexception web-streams-polyfill \
  2>/dev/null || true

echo "=== Packaging app ==="
tar -czf /tmp/sitesensei_deploy.tar.gz dist/ package.json package-lock.json

echo "=== Uploading to server ==="
scp -i ~/.ssh/itex_key -o StrictHostKeyChecking=no /tmp/sitesensei_deploy.tar.gz ubuntu@154.65.101.96:/opt/sitesensei/deploy.tar.gz
scp -i ~/.ssh/itex_key -o StrictHostKeyChecking=no /tmp/itex_server_env ubuntu@154.65.101.96:/tmp/itex_server_env
scp -i ~/.ssh/itex_key -o StrictHostKeyChecking=no /tmp/google_all_deps.tar.gz ubuntu@154.65.101.96:/tmp/google_all_deps.tar.gz

echo "=== Deploying on server ==="
ssh -i ~/.ssh/itex_key -o StrictHostKeyChecking=no ubuntu@154.65.101.96 '
  cd /opt/sitesensei
  sudo tar -xzf deploy.tar.gz
  sudo rm deploy.tar.gz
  sudo tar -xzf /tmp/google_all_deps.tar.gz -C /opt/sitesensei/node_modules/
  rm /tmp/google_all_deps.tar.gz
  sudo cp /tmp/itex_server_env /opt/sitesensei/.env
  sudo chmod 600 /opt/sitesensei/.env
  rm /tmp/itex_server_env
  echo "--- Restarting server ---"
  sudo pm2 restart sitesensei --update-env
  sleep 6
  sudo pm2 status
  curl -s -o /dev/null -w "HTTP: %{http_code}\n" http://localhost:3000/
'

# Clean up temp files
rm -f /tmp/sitesensei_deploy.tar.gz /tmp/itex_server_env /tmp/google_all_deps.tar.gz

echo "=== Deployment complete! ==="
echo "Site: https://sitesensei.gasco.digital"
