---
name: Database targeting
description: Which database connection must receive schema changes for the running SiteSensei app
---

Apply runtime schema changes to the app's existing Neon database connection, not merely the workspace's managed development database.

**Why:** Both databases can be reachable, so a migration against the managed database can report success while the running server still fails with missing-column errors on Neon.

**How to apply:** After an additive schema change, target the connection used by the app and confirm by restarting the server and checking worker/startup logs. ITEX production migrations remain handled by the deployment script.