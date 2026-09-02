---
name: Gmail report delivery
description: Google Workspace constraints for server-side client service-report email.
---

When a delegated Workspace user’s primary address differs from the required sender, the sender must also be configured as a Gmail “Send mail as” identity. Delivery retry recovery that searches Sent mail also requires read access.

**Why:** Domain-wide delegation alone does not guarantee that Gmail permits a different alias in the From header, and send-only access cannot verify an earlier delivery after a timeout.

**How to apply:** When changing the sender or credential, verify the delegated mailbox and its Send-as identity before enabling delivery.