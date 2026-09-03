---
name: Android signature capture
description: Touch handling required for react-native-signature-canvas inside the mobile completion form.
---

When `react-native-signature-canvas` is rendered inside a React Native `ScrollView`, disable the parent scroll view from the canvas `onBegin` callback and re-enable it from `onEnd`.

**Why:** On Android, the parent scroll responder can take over a stroke after the initial touch, leaving only a dot in the WebView canvas. This is especially easy to trigger when form content above the canvas makes the user scroll to reach it.

**How to apply:** Keep the signature canvas nested in the form scroll view, but pass `scrollEnabled` state to the parent and wire both signature pages’ `onBegin`/`onEnd` callbacks to toggle that state.