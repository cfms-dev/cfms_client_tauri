# CFMS Client

[![CI](https://github.com/cfms-dev/cfms_client_tauri/actions/workflows/ci.yml/badge.svg)](https://github.com/cfms-dev/cfms_client_tauri/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/cfms-dev/cfms_client_tauri?display_name=tag)](https://github.com/cfms-dev/cfms_client_tauri/releases)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)

**CFMS Client** is the cross-platform Tauri client for the [Confidential File Management System (CFMS)](https://github.com/cfms-dev). It connects securely to authorized CFMS servers, handles client-side decryption and transfers in Rust, and provides a Fluent 2 workspace across desktop (Windows, macOS, Linux) and Android (with iOS project support).

> [!IMPORTANT]
> This client is intended only for deployed CFMS servers you are authorized to access. It is not a general-purpose cloud drive.
> Please also note that a given version of a client is typically only compatible with specific protocol versions.

## Screenshots

| Connect to Server (Dark)                                | Settings Overview (Light)                                 |
| ------------------------------------------------------- | --------------------------------------------------------- |
| ![Connect to Server](docs/screenshots/connect-dark.png) | ![Settings Overview](docs/screenshots/settings-light.png) |

| Connection & Security (mTLS / CRL)                                                 | About & Changelog                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------- |
| ![Connection and Security Settings](docs/screenshots/connection-security-dark.png) | ![About and Changelog](docs/screenshots/about-dark.png) |

## Features

- **Secure transport & authentication** — WSS with bundled trusted CA roots, best-effort [CRL revocation checking](docs/security/crl.md), mTLS client certificates, HTTP/SOCKS proxy support, password and OpenSSH/TPM/Android Keystore public-key sign-in, MFA/TOTP, and short-lived privilege elevation.
- **File workspace** — Directory browsing, server search with grouped results and previews, sorting, favorites, breadcrumbs, file revisions, recycle bin, drag-and-drop uploads, and keyboard-first context menus.
- **Reliable encrypted transfers** — Chunked uploads/downloads with local AES-256-GCM decryption, persistent queues, pause/resume, retries, and upload-conflict handling.
- **Access & administration** — CACL access-rule editor and grants, user/group management, schema-driven server settings, filtered audit logs, scheduled tasks, and diagnostics (subject to server permissions).
- **Privacy & client hardening** — Encrypted local preferences, app lock (PIN, biometrics, or passkeys), screen protection, emergency lockdown handling, and signed in-app updates with release highlights.
- **Cross-platform Fluent 2 UI** — English and Simplified Chinese, light/dark themes, locally bundled Noto Sans / Noto Serif / JetBrains Mono fonts, virtualized lists, and touch-adapted controls.

## Getting started

### Prerequisites

- [Node.js](https://nodejs.org/) 24+ and [pnpm](https://pnpm.io/) 12+ (do not use `npm`)
- [Rust stable](https://www.rust-lang.org/tools/install) with `rustup`
- Platform-specific Tauri dependencies (on Windows: Visual Studio **Desktop development with C++** and WebView2 Runtime; see [BUILD.md](BUILD.md) for Linux, macOS, and mobile toolchains)

### Clone and install

```powershell
git clone --recurse-submodules https://github.com/cfms-dev/cfms_client_tauri.git
Set-Location cfms_client_tauri
pnpm install --frozen-lockfile
```

If you cloned without submodules, initialize the CA certificate store with:

```powershell
git submodule update --init --recursive
```

### Develop, check, and build

```powershell
# Desktop app (starts Vite + Tauri shell)
pnpm tauri dev

# Frontend checks & tests
pnpm check
pnpm test
pnpm build

# Desktop installer / bundle
pnpm tauri build
```

For Android and iOS builds (`pnpm tauri android ...` / `pnpm tauri ios ...`), signing secrets, and release workflows, see [BUILD.md](BUILD.md).

## Security model

- Sensitive networking, cryptography, and file I/O run in the Rust service layer across the Tauri IPC boundary rather than directly in the WebView.
- Authorized files are decrypted locally on the client device; use trusted endpoints, keep system screen lock and app lock enabled, and avoid disabling TLS verification outside controlled troubleshooting.
- App lock is a UI privacy barrier rather than an OS-level authorization boundary: active transfers continue while the UI is locked.
- Update checks and CA store refreshes optionally accept a GitHub personal access token in **Settings → GitHub API** (stored in the OS credential store and used only for GitHub API requests).

## Project layout

```text
src/                    SvelteKit pages, domain features, Fluent UI components, and IPC adapters
src-tauri/              Tauri shell, native plugins, IPC command registry, and bundle resources
crates/
  core/                 Shared protocol types, constants, and error definitions
  crypto/               PBKDF2, AES-256-GCM, DEK lifecycle, and encrypted local config
  transport/            TLS, CRL validation, proxy tunneling, and multiplexed WebSocket streams
  transfer/             Chunked encrypted upload/download, verification, and decryption
  service/              Connection, RPC, preferences, app lock, and persistent transfer queues
static/                 Icons, bundled variable fonts, and static assets
scripts/                Version sync, Fluent asset generation, and architecture/i18n validators
docs/                   Architecture, testing conventions, protocol notes, and security docs
```

See [the architecture guide](docs/architecture.md) for layer boundaries and [the testing guide](docs/testing.md) for test suites.

## Contributing

Issues and pull requests are welcome. Before opening a PR, run:

```powershell
pnpm check
pnpm test
pnpm app:version:check
cargo test --workspace --no-default-features --locked -- --test-threads=4
```

Keep changes focused, add tests where appropriate, and never commit build artifacts, private keys, certificates, or confidential documents.

## License

Licensed under the [Apache License 2.0](LICENSE).
