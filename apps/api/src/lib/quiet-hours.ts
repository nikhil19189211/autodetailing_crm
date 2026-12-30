interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function getLocalParts(date: Date, timeZone: string): LocalParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const read = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
  };
}

function localTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
  let guess = new Date(targetAsUtc);

  for (let i = 0; i < 2; i++) {
    const p = getLocalParts(guess, timeZone);
    const currentAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, 0);
    const diffMs = targetAsUtc - currentAsUtc;
    if (diffMs === 0) break;
    guess = new Date(guess.getTime() + diffMs);
  }
  return guess;
}

/**
 * Ensures automated customer emails only send during local daytime hours (default 09:00-19:00).
 * Safe across DST transitions in all T1 IANA timezones.
 */
export function clampToShopDaytime(
  targetUtc: Date,
  timeZone: string,
  startHour = 9,
  endHour = 19,
): Date {
  let safeTz = timeZone;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: safeTz });
  } catch {
    safeTz = 'America/Chicago';
  }

  const local = getLocalParts(targetUtc, safeTz);
  if (local.hour >= startHour && local.hour < endHour) {
    return targetUtc;
  }

  if (local.hour < startHour) {
    return localTimeToUtc(local.year, local.month, local.day, startHour, 0, safeTz);
  }

  // Shift to next calendar day at startHour:00 local time.
  const nextDaySeed = new Date(Date.UTC(local.year, local.month - 1, local.day + 1, 12, 0, 0));
  const nextY = nextDaySeed.getUTCFullYear();
  const nextM = nextDaySeed.getUTCMonth() + 1;
  const nextD = nextDaySeed.getUTCDate();
  return localTimeToUtc(nextY, nextM, nextD, startHour, 0, safeTz);
}

export function toSqliteUtc(date: Date): string {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}
