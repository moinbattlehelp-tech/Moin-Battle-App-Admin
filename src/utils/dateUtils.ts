// Indian Standard Time (IST - Asia/Kolkata) Utility Functions for MOIN BATTLE Esports

function parseSafeDate(dateInput: unknown): Date | null {
  if (!dateInput) return null;
  try {
    let d: Date;
    if (dateInput instanceof Date) {
      d = dateInput;
    } else if (typeof (dateInput as any)?.toDate === 'function') {
      d = (dateInput as any).toDate();
    } else if (typeof (dateInput as any)?.toMillis === 'function') {
      d = new Date((dateInput as any).toMillis());
    } else if (typeof (dateInput as any)?.seconds === 'number') {
      d = new Date((dateInput as any).seconds * 1000);
    } else if (typeof (dateInput as any)?._seconds === 'number') {
      d = new Date((dateInput as any)._seconds * 1000);
    } else if (typeof dateInput === 'number') {
      if (!Number.isFinite(dateInput) || dateInput <= 0) return null;
      d = new Date(dateInput > 1e11 ? dateInput : dateInput * 1000);
    } else if (typeof dateInput === 'string') {
      const trimmed = dateInput.trim();
      if (!trimmed) return null;
      if (/^\d+$/.test(trimmed)) {
        const n = Number(trimmed);
        d = new Date(n > 1e11 ? n : n * 1000);
      } else {
        d = new Date(trimmed);
      }
    } else {
      return null;
    }
    return isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

export function formatISTDate(dateInput: string | number | Date | any): string {
  const d = parseSafeDate(dateInput);
  if (!d) return 'Date Not Available';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }).format(d);
  } catch {
    return 'Date Not Available';
  }
}

export function formatISTDateTime(dateInput: string | number | Date | any): string {
  const d = parseSafeDate(dateInput);
  if (!d) return 'Date Not Available';
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(d) + ' IST';
  } catch {
    return 'Date Not Available';
  }
}

export function getTodayISTDateString(): string {
  try {
    const now = new Date();
    // en-CA formats reliably as YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(now);
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

/**
 * Calculates remaining seconds until match start in IST
 */
export function getSecondsUntilMatch(matchDate: string, matchTime: string): number {
  try {
    if (!matchDate) return 999999;
    const timeStr = matchTime || '19:00';
    const [year, month, day] = matchDate.split('-').map(Number);
    const [hours, minutes] = timeStr.split(':').map(Number);

    if (isNaN(year) || isNaN(month) || isNaN(day)) return 999999;

    // Build ISO string in Indian Standard Time (+05:30)
    const pad = (n: number) => String(n).padStart(2, '0');
    const isoString = `${year}-${pad(month)}-${pad(day)}T${pad(hours || 0)}:${pad(minutes || 0)}:00+05:30`;
    const targetTime = new Date(isoString).getTime();

    if (isNaN(targetTime)) return 999999;

    const diffMs = targetTime - Date.now();
    return Math.floor(diffMs / 1000);
  } catch {
    return 999999;
  }
}

/**
 * Returns today (if Sunday) or upcoming Sunday YYYY-MM-DD in IST for Sunday Special defaults.
 */
export function getNextSundayISTDateString(): string {
  try {
    const todayStr = getTodayISTDateString();
    const [year, month, day] = todayStr.split('-').map(Number);
    const d = new Date(Date.UTC(year, month - 1, day));
    const dayOfWeek = d.getUTCDay(); // 0 = Sunday
    const daysUntilSunday = dayOfWeek === 0 ? 0 : 7 - dayOfWeek;
    d.setUTCDate(d.getUTCDate() + daysUntilSunday);
    return d.toISOString().split('T')[0];
  } catch {
    return getTodayISTDateString();
  }
}
