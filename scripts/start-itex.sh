#!/bin/bash
set -e

# PM2 can retain environment values from the previous process. Clear the
# variables managed by /opt/sitesensei/.env so Node's dotenv parser loads the
# exact values, including JSON credentials whose quotes Bash would strip.
unset NODE_ENV
unset PORT
unset DATABASE_URL
unset SESSION_SECRET
unset GOOGLE_CALENDAR_SYNC_ENABLED
unset GOOGLE_CALENDAR_CREDENTIALS
unset GOOGLE_CALENDAR_ID
unset GOOGLE_WORKSPACE_EMAIL_ENABLED
unset GOOGLE_WORKSPACE_CREDENTIALS

exec node --env-file=/opt/sitesensei/.env /opt/sitesensei/dist/index.js