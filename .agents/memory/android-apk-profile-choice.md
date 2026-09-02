---
name: Android APK profile choice
description: Which EAS profile to use for standalone field-app APKs versus Expo development clients.
---

Use the EAS `preview` profile when producing an APK for installation and standalone field use. Reserve `developmentClient: true` builds for developers who will connect the app to a running Metro server.

**Why:** A development-client APK is substantially larger and does not behave like the standalone app when opened without Metro, which can be mistaken for a launch regression.

**How to apply:** When the user asks for a development, test, or installable APK but expects the field app to open independently, interpret that as a preview/internal-distribution APK unless they explicitly request an Expo dev client.