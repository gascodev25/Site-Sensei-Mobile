#!/bin/bash
# SiteSensei nightly database backup script
# Runs via cron at 23:00 SAST (21:00 UTC) on the ITEX server
# Stores 90 days of compressed backups in /opt/sitesensei/backups/

set -euo pipefail

BACKUP_DIR="/opt/sitesensei/backups"
ENV_FILE="/opt/sitesensei/.env"
LOG_FILE="$BACKUP_DIR/backup.log"
RETENTION_DAYS=90
DATE=$(date +%Y-%m-%d)
BACKUP_FILE="$BACKUP_DIR/sitesensei-$DATE.sql.gz"
LOCK_FILE="/tmp/sitesensei-backup.lock"

# Prevent overlapping runs via flock (non-blocking)
exec 200>"$LOCK_FILE"
if ! flock -n 200; then
  echo "$(date '+%Y-%m-%d %H:%M:%S') Another backup is already running. Exiting." | tee -a "$LOG_FILE"
  exit 0
fi

# Ensure backup directory exists
mkdir -p "$BACKUP_DIR"

log() {
  echo "$(date '+%Y-%m-%d %H:%M:%S') $*" | tee -a "$LOG_FILE"
}

log "=== Backup started ==="

# Load DATABASE_URL from .env
if [ ! -f "$ENV_FILE" ]; then
  log "ERROR: $ENV_FILE not found"
  exit 1
fi

DATABASE_URL=$(grep '^DATABASE_URL=' "$ENV_FILE" | cut -d'=' -f2- | tr -d '"' | tr -d "'")
if [ -z "$DATABASE_URL" ]; then
  log "ERROR: DATABASE_URL not found in $ENV_FILE"
  exit 1
fi

# Run pg_dump and compress
log "Dumping database to $BACKUP_FILE ..."
if pg_dump "$DATABASE_URL" | gzip > "$BACKUP_FILE"; then
  SIZE=$(du -sh "$BACKUP_FILE" | cut -f1)
  log "SUCCESS: $BACKUP_FILE ($SIZE)"
else
  EXIT_CODE=$?
  log "ERROR: pg_dump failed with exit code $EXIT_CODE"
  rm -f "$BACKUP_FILE"
  exit $EXIT_CODE
fi

# Verify the file is a valid gzip archive
if ! gunzip -t "$BACKUP_FILE" 2>/dev/null; then
  log "ERROR: Backup file failed integrity check — deleting"
  rm -f "$BACKUP_FILE"
  exit 1
fi
log "Integrity check passed"

# Prune backups older than retention period
PRUNED=$(find "$BACKUP_DIR" -name "sitesensei-*.sql.gz" -mtime +$RETENTION_DAYS -print -delete 2>/dev/null | wc -l)
if [ "$PRUNED" -gt 0 ]; then
  log "Pruned $PRUNED backup(s) older than $RETENTION_DAYS days"
fi

# Show current backup count and total size
COUNT=$(find "$BACKUP_DIR" -name "sitesensei-*.sql.gz" | wc -l)
TOTAL=$(du -sh "$BACKUP_DIR" --exclude="$LOG_FILE" 2>/dev/null | cut -f1 || echo "unknown")
log "Backup store: $COUNT file(s), ~$TOTAL total"
log "=== Backup complete ==="
