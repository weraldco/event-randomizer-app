"use client";

import { Component, type ReactNode } from "react";

/** Starts downloading a scene's code (three.js is large); safe to call many times. */
export const loadEnvelopeScene = () => import("./envelope-scene");
export const loadGiftBoxScene = () => import("./giftbox-scene");

/** If a scene fails to download or draw, tell the caller so it can show the plain reveal instead. */
export class SceneBoundary extends Component<{ onFail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
