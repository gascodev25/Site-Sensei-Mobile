---
name: ITEX mobile upload limit
description: Required Nginx request-size configuration for mobile field-report submissions.
---

The ITEX Nginx virtual host must set `client_max_body_size 20m`, matching the Express JSON body limit.

**Why:** Mobile field reports embed signatures and photos as base64. Nginx's default request limit rejected them with HTTP 413 before Express saw the request, while the app displayed only a generic submission failure.

**How to apply:** Preserve this directive when replacing or regenerating the SiteSensei Nginx configuration. For failed mobile submissions, check Nginx access logs as well as PM2 logs because proxy-level rejections never appear in application logs.