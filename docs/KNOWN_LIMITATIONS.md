# Known Limitations & Operational Boundaries

Please review and share these operational boundaries with the client:

1. **Single-Device Local Storage (No Cloud Sync)**:
   - All data is stored inside the browser's IndexedDB on the specific device and browser profile. Bills created on one computer do not automatically appear on another phone/PC unless exported via JSON backup and restored on the second device.

2. **Browser Data Clearing Risk**:
   - If a user runs **"Clear browsing data / Cookies and other site data"** in Chrome/Edge or uninstalls the browser without taking a JSON backup, IndexedDB data on that device will be permanently erased.
   - **Mitigation**: The app requests `navigator.storage.persist()`, stores 10 rolling internal snapshots, warns at 80% quota, and displays a red banner whenever no JSON backup has been taken in 24 hours.

3. **File System Access API Browser Support**:
   - Picking a permanent backup folder (`showDirectoryPicker`) is supported in desktop **Google Chrome** and **Microsoft Edge**.
   - On Firefox, Safari, or mobile browsers, backups safely fall back to standard `.json` file downloads into the Downloads folder.

4. **Thermal Printer Behavior**:
   - Browser `window.print()` opens the OS print dialog. For silent/one-click thermal printing without the Chrome print dialog, launch Chrome with `--kiosk-printing` or package later with Tauri/Electron.
   - Users should uncheck *"Headers and footers"* once in the Chrome print preview dialog for clean 58mm/80mm receipts.

5. **Logo Size**:
   - Shop logos are stored locally in IndexedDB as base64 data URLs and are capped at 300 KB to keep JSON backups lightweight and fast.

6. **PDF / Excel vs JSON Restore**:
   - **PDF** and **Excel/CSV** exports are read-only reports for humans and accountants. Only the **`.json` Backup** file is valid for full database restore.
