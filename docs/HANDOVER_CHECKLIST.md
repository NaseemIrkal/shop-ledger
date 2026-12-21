# Client Handover Checklist

Complete these steps on the client's shop PC / tablet before final sign-off:

## 1. Disable Demo Data Button (Production Readiness)
- [ ] Open `src/config/features.ts` and set `enableDemoSeedButton: false` (or keep `true` only if the client wants a sandbox test profile).
- [ ] Run `npm run build` and deploy the `dist/` folder (or serve locally via `vite preview` / local static server).

## 2. Install as PWA & Verify Offline Mode
- [ ] Open the app in Chrome or Edge.
- [ ] Wait for `"App cached! Ready to work 100% offline."` toast.
- [ ] Click **Install** in the browser address bar to create the Desktop / Start Menu shortcut.
- [ ] Disconnect Wi-Fi / LAN and confirm the app opens, creates a test bill, and refreshes cleanly offline.

## 3. Shop Profile & Printer Setup
- [ ] Go to **Settings -> Shop & Invoice** and enter Shop Name, Address, Phone, GSTIN (if applicable), Tax Mode (`Exclusive` vs `Inclusive`), Invoice Prefix, and Footer.
- [ ] Upload Shop Logo (< 300 KB) if desired.
- [ ] Set **Default Print Layout** (`80mm`, `58mm`, or `A4`) and run a test print to the thermal/laser printer (disable browser print headers/footers in the Chrome print dialog).

## 4. Security & PIN Setup
- [ ] Go to **Settings -> Security & Roles**.
- [ ] Set an **Owner PIN** (4–8 digits) and enable **PIN Lock Screen**.
- [ ] Optionally set a **Staff PIN** for counter helpers (restricts profit view, deletions, price edits, and backup restore).
- [ ] Record the Owner PIN safely in the client's physical diary.

## 5. Backup Folder Setup & Restore Drill
- [ ] Create a dedicated backup folder on a non-OS drive or synced drive (e.g., `D:\ShopLedgerBackups` or Google Drive/OneDrive synced folder).
- [ ] Go to **History & Backup -> Backup, Export & Snapshots -> Choose Backup Folder** and grant read/write access.
- [ ] Click **Backup Now (JSON)** and verify the `.json` file appears in that folder.
- [ ] Test **Restore** once with the client watching so they know how recovery works if the PC is formatted.

## 6. Storage & Integrity Verification
- [ ] Go to **Settings -> Integrity & Logs**.
- [ ] Verify **Persistent Storage** shows `Granted` (installing the PWA usually grants this automatically in Chrome/Edge).
- [ ] Verify **Database Integrity Check** shows green/healthy.
