# SiteSensei Database Restore Guide

Backups are stored on the ITEX server at `/opt/sitesensei/backups/` as compressed SQL dumps:
`sitesensei-YYYY-MM-DD.sql.gz`

---

## List available backups

```bash
ls -lh /opt/sitesensei/backups/sitesensei-*.sql.gz
```

## Restore from a specific date

> ⚠️ **WARNING: This replaces ALL current data with the backup. It cannot be undone.**
> Take a safety snapshot first (see below).

```bash
# 1. (Recommended) Snapshot current state before restoring
SAFETY_FILE="/opt/sitesensei/backups/pre-restore-$(date +%Y-%m-%d-%H%M%S).sql.gz"
source /opt/sitesensei/.env
pg_dump "$DATABASE_URL" | gzip > "$SAFETY_FILE"
echo "Safety snapshot: $SAFETY_FILE"

# 2. Restore from chosen date (replace YYYY-MM-DD)
RESTORE_DATE="YYYY-MM-DD"
gunzip -c "/opt/sitesensei/backups/sitesensei-$RESTORE_DATE.sql.gz" | psql "$DATABASE_URL"

echo "Restore complete. Restart the app if needed:"
echo "  sudo pm2 restart sitesensei"
```

## Run a manual backup now

```bash
sudo bash /opt/sitesensei/scripts/db-backup.sh
```

## Check backup logs

```bash
tail -50 /opt/sitesensei/backups/backup.log
```

## Verify a backup file is intact

```bash
gunzip -t /opt/sitesensei/backups/sitesensei-YYYY-MM-DD.sql.gz && echo "OK"
```

## Cron schedule

The backup runs automatically at **23:00 SAST (21:00 UTC)** every night.

```bash
# View cron entry
sudo crontab -l | grep db-backup

# View recent cron output
grep db-backup /var/log/syslog | tail -20
```

## Retention policy

Backups older than **90 days** are automatically deleted after each nightly run.
