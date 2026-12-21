/**
 * Date formatting utilities.
 * Dates are stored as ISO strings and always displayed in DD/MM/YYYY format.
 */
export function formatDateDDMMYYYY(isoOrEpoch: string | number | Date): string {
  const d = isoOrEpoch instanceof Date ? isoOrEpoch : new Date(isoOrEpoch);
  if (Number.isNaN(d.getTime())) return '--/--/----';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeDDMMYYYY(isoOrEpoch: string | number | Date): string {
  const d = isoOrEpoch instanceof Date ? isoOrEpoch : new Date(isoOrEpoch);
  if (Number.isNaN(d.getTime())) return '--/--/---- --:--';
  const datePart = formatDateDDMMYYYY(d);
  let hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${datePart}, ${String(hours).padStart(2, '0')}:${minutes} ${ampm}`;
}

/**
 * Returns local YYYY-MM-DD key so IST/local days match calendar days accurately.
 */
export function toLocalDateKey(isoOrDate: string | Date = new Date()): string {
  const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function getLocalDayRange(daysAgo = 0): { startIso: string; endIso: string; dateKey: string } {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
  const start = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 0, 0, 0, 0);
  const end = new Date(target.getFullYear(), target.getMonth(), target.getDate(), 23, 59, 59, 999);
  return {
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    dateKey: toLocalDateKey(target),
  };
}
