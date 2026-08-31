---
name: Expo EAS authorization
description: How Expo access differs between the Replit connection and EAS CLI builds.
---

The Replit Expo connection may expose launch-log tools without authenticating the local EAS CLI. Standalone remote builds require an `EXPO_TOKEN` stored securely as a Replit Secret.

**Why:** Connecting Expo through Replit left `eas whoami` signed out, so build submission still failed until an Expo access token was supplied through the secure secrets flow.

**How to apply:** Before submitting an EAS build, run `eas whoami`. If it is signed out despite an attached Expo connection, request `EXPO_TOKEN` through the secure secrets form; never ask for or paste the token in chat.