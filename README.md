# ShopLedger — Offline-First Business & Billing PWA

**Live Demo:** https://gentle-bavarois-4e5bdd.netlify.app/ *(Click **Load Sample Demo Data** on the Billing screen to populate sample items, customers, and bills immediately.)*

A production-ready, offline-first Tally-style business management web application built for retail shops using **Vite + React + TypeScript + Dexie (IndexedDB)**. Runs 100% locally in the browser with zero external CDNs, APIs, or cloud dependencies.

## Features
- **Zero Internet Dependency**: All fonts (`@fontsource/inter`), icons (`lucide-react`), charts (`chart.js`), PDF generator (`jspdf`), Excel exporter (`xlsx`), and IndexedDB layer (`dexie`) are bundled locally.
- **Integer Paise Precision**: All money is stored in integer paise (`₹100.50` = `10050`) and formatted in Indian `en-IN` format. Dates are displayed in `DD/MM/YYYY`.
- **Atomic Transactions & Multi-Tab Lock**: Saving a bill runs in one atomic IndexedDB transaction (`validate stock -> deduct stock -> create sale & line items -> update customer udhaar -> generate sequential invoice -> write audit log -> clear draft`), protected by `navigator.locks` + `BroadcastChannel` across tabs.
- **Power-Cut & Crash Safety**: Active billing carts auto-save to IndexedDB and recover automatically on reopen.
- **Fault Tolerance**: Startup integrity checker + 1-click repair, rolling local snapshots (every N bills / X minutes, keeping last 10), SHA-256 checksummed JSON backups with schema migration (`v1 -> v2`), File System Access API backup folder support, append-only audit log, and downloadable local error log.
- **Printable Invoices**: A4, 80mm thermal, and 58mm thermal layouts + A4 PDF download.
- **Role-Based PIN Lock**: Owner & Staff modes (Staff cannot see profit, edit prices, delete records, or restore backups).

## Project Structure
```text
shop-ledger/
├── public/                     # Local SVG PWA icons
├── docs/                       # Client guide (Hindi/English), handover & test checklists
├── src/
│   ├── config/features.ts      # Feature flags (demo seed toggle, snapshot intervals)
│   ├── db/                     # Dexie schema v1->v2, migrations, Web Locks, defaults
│   ├── services/               # Atomic billing, inventory, customers, dashboard, backup, integrity, export
│   ├── utils/                  # Paise math, milli-unit qty, DD/MM/YYYY dates, crypto, validation
│   ├── context/AppContext.tsx  # App state, storage persistence, integrity & backup alerts
│   ├── components/             # ErrorBoundary, PinLockScreen, SwUpdatePrompt, InvoicePrintModal
│   ├── pages/                  # Billing, Dashboard, Inventory, Customers, History & Backup, Settings
│   └── tests/                  # Vitest + fake-indexeddb unit & integration tests
└── vite.config.ts              # Vite + Workbox PWA precaching config
```

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Run in Development
```bash
npm run dev
```

### 3. Run Automated Tests
```bash
npm test
```

### 4. Production Build & Preview
```bash
npm run build
npm run preview
```

## Install as Offline PWA (Desktop / Android)
1. Open the built app (`npm run preview` or hosted local/HTTPS server) in **Google Chrome** or **Microsoft Edge**.
2. Wait 2 seconds for the `"App cached! Ready to work 100% offline"` notification.
3. Click the **Install App** icon in the browser address bar (or `Menu -> Install ShopLedger`).
4. Once installed, the app launches in its own window and works 100% offline.

## Backup & Restore Steps
- **Backup**: Go to **History & Backup -> Backup, Export & Snapshots -> Backup Now (JSON)**. On Chrome/Edge Desktop, click **Choose Backup Folder** once to save backups directly into a dedicated folder (e.g., `D:\ShopBackups`).
- **Restore**: Log in as **Owner**, go to **History & Backup -> Backup, Export & Snapshots -> Select .json Backup File to Restore**. The app validates the SHA-256 checksum and schema version, saves a pre-restore safety snapshot automatically, and restores cleanly.
- **Accountant Exports**: Use **Full Record PDF**, **Excel (.xlsx)**, or **Sales CSV** in the same panel.
