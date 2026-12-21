# Manual QA & Acceptance Test Checklist

Run through each check before delivering to the client:

## 1. Automated Test Suite (Already Verified via Vitest)
- [ ] `npm test` passes 100% (money paise math, tax inclusive/exclusive, milli-unit validation, atomic stock rollback, double-submit idempotency, bill cancellation reversal, schema v1->v2 migration, checksum tampering rejection, integrity repair, 500-bill performance).

## 2. Offline PWA Verification
- [ ] Build (`npm run build`) and serve (`npm run preview`).
- [ ] Open Chrome DevTools -> Application -> Service Workers: confirm SW is activated and assets are precached.
- [ ] Switch Network to **Offline** in DevTools (or turn off Wi-Fi).
- [ ] Reload the page -> App loads cleanly without errors, header badge shows `Offline`.
- [ ] Create a bill, add a customer, record an expense -> everything saves to IndexedDB.

## 3. Browser-Restart Persistence & Power-Cut Draft Recovery
- [ ] In **Billing**, add 3 items to the cart without clicking Save.
- [ ] Close the browser tab / restart the browser completely.
- [ ] Reopen the app -> confirm the 3 cart items are still in **Billing** automatically.

## 4. Atomic Rollback & Double-Submit Prevention
- [ ] Attempt to save a bill with a Walk-in customer using `Credit (Udhaar)` -> verify clear error message and zero records created.
- [ ] Attempt to bill quantity higher than available stock -> verify billing blocks cleanly and stock remains unchanged.

## 5. Cancelled Bill / Sales Return Reversal
- [ ] Create a `Credit` bill for a customer (e.g., ₹500) using an item with stock `10`.
- [ ] Verify stock is `9` and customer due is `₹500`.
- [ ] Go to **History & Backup -> Bills**, click **Cancel/Return**, enter a reason.
- [ ] Verify bill status shows `CANCELLED` (not deleted), stock returns to `10`, and customer due returns to `₹0`.

## 6. Backup, Tamper Detection & Restore
- [ ] Download a JSON backup from **History & Backup -> Backup Now (JSON)**.
- [ ] Make a test edit to the downloaded JSON file in Notepad and try restoring -> verify checksum error rejects it without touching live data.
- [ ] Load the unmodified JSON backup -> verify pre-restore safety snapshot is created and all records restore cleanly.

## 7. Thermal & A4 Print Check
- [ ] Open any bill -> **View/Print**.
- [ ] Toggle between `80mm`, `58mm`, and `A4` previews.
- [ ] Click **Print** -> verify print preview isolates only the receipt (no navbar/buttons visible) and **Save PDF** downloads a clean A4 invoice PDF.

## 8. Staff Role & PIN Lock Check
- [ ] Enable PIN Lock in **Settings -> Security & Roles** with Owner PIN & Staff PIN.
- [ ] Lock app and sign in as **Staff**:
  - Verify Gross/Net Profit is hidden on Dashboard.
  - Verify Buy Cost and Edit Prices / Delete buttons are blocked in Inventory.
  - Verify Restore Backup is disabled in History & Backup.
