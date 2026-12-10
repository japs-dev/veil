# VEIL — Urban Exploration, Fog-of-War & Photo Journal

Local-first **Android App (Capacitor)** + **Laptop / Mobile PWA** combining *Fog of World*-style street exploration, *Polarsteps*-style photo pinning, and streaming Google Maps Timeline / GPX imports.

## Architecture Highlights
- **Single Codebase, Native Android Tracking:** React 19 + TypeScript + Tailwind CSS v4 + MapLibre GL JS + Capacitor 7.
  - **Android:** Custom `VeilLocationService` (`ForegroundService` + `FusedLocationProviderClient`) tracks reliably with the screen off in your pocket and displays live stats in a persistent notification; compressed photos persist on native storage (`@capacitor/filesystem`).
  - **Laptop / Web PWA:** Full big-screen exploration, collapsible photo journal drawer, drag-and-drop imports, Screen Wake Lock, Walk Simulator, and offline PWA shell.
- **60fps Multi-Resolution Fog Engine:** Web Mercator isotropic grid with `cos(lat)` true `km²` area math, 3-level LOD pyramid (street / city / world), in-memory `KDBush` spatial index, and offscreen soft-edge brush stamping.
- **Streaming 200 MB Importer:** Dedicated Web Worker using `ReadableStream` chunked parsing for Android `Timeline.json`, iOS `location-history.json`, Legacy Takeout `Records.json`, and `.gpx`, with interval-based Walking & Running filtering and path densification.
- **Portable `.veil.zip` Sync:** Export/restore tracks, spatial cells, and compressed photos as a single archive to transfer freely between your Android phone and laptop browser.

## Commands

```bash
# Laptop / Web development server
npm run dev

# Run unit & integration tests (Vitest)
npm test

# Build PWA for GitHub Pages (base: /veil/)
npm run build

# Build & sync Capacitor Android app (base: ./)
npm run build:android

# Compile Android Debug APK (requires Android SDK / Android Studio)
cd android && ./gradlew assembleDebug
```

## CI/CD (GitHub Actions)
- **`.github/workflows/deploy.yml`** — Tests, builds, and deploys the PWA to GitHub Pages on push to `main`.
- **`.github/workflows/build-android.yml`** — Builds `app-debug.apk` on push to `main` or tags and uploads it as a downloadable workflow artifact.
