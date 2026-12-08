# Antigravity Hub — Standalone Project Overview App

A dedicated, installable standalone desktop & web application for **Chouaïbe Kaudeer** that opens completely separate from Antigravity while staying live-synced with your GitHub repositories, Google Drive (`My Drive > Antigravity`), and Antigravity project registry (`projects.json`).

## Live App URL
- **Open Standalone Web App / Install PWA**: [https://chouaibe-k.github.io/antigravity-hub/](https://chouaibe-k.github.io/antigravity-hub/)

## Run in Its Own Separate Desktop Window
1. **Browser Install (1-Click)**: Open the live URL in Chrome or Microsoft Edge and click the **Install** icon in the address bar (or the **"Install Standalone App"** button in the sidebar). It creates a native desktop window with its own taskbar icon.
2. **Windows Shortcut Installer**: Double-click `launchers/Install-Desktop-Shortcut.bat` (also staged in `My Drive > Antigravity > Antigravity Hub App`) to pin **Antigravity Hub** to your Windows Desktop & Start Menu in borderless `--app=` mode.

## Live Sync & Antigravity Connection
- **Automatic Public GitHub Sync**: Fetches all public repositories under `@chouaibe-k` live on load (auto-discovering newly created repos and live push dates).
- **Optional Private Repo Sync & Cloud Save**: Click **Connections** in the app sidebar to paste a GitHub Personal Access Token (stored strictly in your local browser storage) for live private repo sync, recent commit feeds, and 1-click cloud write-back to `projects.json`.
- **Sync From Antigravity**: Inside Antigravity, run `./hub.py sync` (or ask Antigravity to *"Sync my Antigravity Hub"*) to pull the latest GitHub + Google Drive changes and push `projects.json` straight to this app.
- **Antigravity Bridge**: Open any project dossier to copy pre-filled context handoff prompts (Resume Work, Status & Audit, Resolve Questions, Sync to Drive) and jump straight into Antigravity.
