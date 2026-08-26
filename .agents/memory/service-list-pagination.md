---
name: Service list API compatibility
description: Compatibility boundary for paginated service-list requests
---

The service list endpoint supports pagination and server-side filters as an opt-in response shape. Requests without pagination parameters continue returning the legacy service array because dashboard widgets and other screens share this endpoint.

**Why:** Changing the default response to an object would silently break consumers that iterate the existing array.

**How to apply:** Use page/pageSize for new history-scale service screens. Preserve the array response unless all existing consumers are migrated together.