/**
 * datetime.js: current date/time lookup, with optional "days until" math.
 *
 * Models have no clock and are bad at calendar arithmetic, so this tool
 * provides both. It uses the built-in Intl API: no dependencies needed.
 */

const MS_PER_DAY = 86_400_000;

/**
 * Describe "now" in a given IANA timezone.
 *
 * @param {object} [options]
 * @param {string} [options.timezone]   IANA name like "Asia/Tokyo". Defaults to the system timezone.
 * @param {string} [options.targetDate] Optional YYYY-MM-DD date to compare against today.
 * @param {Date}   [now=new Date()]     Injectable so tests are deterministic.
 */
export function getDateTimeInfo({ timezone, targetDate } = {}, now = new Date()) {
  const zone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'long',
      hourCycle: 'h23',
    });
  } catch {
    throw new Error(`Unknown timezone "${zone}". Use an IANA name such as "UTC", "Asia/Tokyo" or "America/New_York".`);
  }

  const parts = Object.fromEntries(formatter.formatToParts(now).map((p) => [p.type, p.value]));
  const date = `${parts.year}-${parts.month}-${parts.day}`;

  const info = {
    timezone: zone,
    date,
    time: `${parts.hour}:${parts.minute}:${parts.second}`,
    weekday: parts.weekday,
    utcIso: now.toISOString(),
  };

  if (targetDate) {
    const target = parseIsoDate(targetDate);
    const today = parseIsoDate(date);
    info.targetDate = targetDate;
    info.daysUntilTarget = Math.round((target - today) / MS_PER_DAY); // negative = in the past
  }

  return info;
}

/** Parse a strict YYYY-MM-DD string to a UTC timestamp, rejecting impossible dates like 2026-02-30. */
function parseIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid date "${value}". Use the format YYYY-MM-DD.`);
  }
  const timestamp = Date.parse(`${value}T00:00:00Z`);
  // Date.parse rolls impossible dates over (Feb 30 -> Mar 2), so verify the round trip.
  if (Number.isNaN(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== value) {
    throw new Error(`"${value}" is not a real calendar date.`);
  }
  return timestamp;
}

export const dateTimeTool = {
  name: 'get_current_datetime',
  description:
    'Get the current date, time and weekday, optionally in a specific timezone. ' +
    'If you pass target_date (YYYY-MM-DD) it also returns how many days from today until that date ' +
    '(negative if the date is in the past). Always use this instead of guessing the date.',
  parameters: {
    type: 'object',
    properties: {
      timezone: {
        type: 'string',
        description: 'IANA timezone name, e.g. "Asia/Tokyo" or "America/New_York". Optional.',
      },
      target_date: {
        type: 'string',
        description: 'Optional date in YYYY-MM-DD format to count the days until.',
      },
    },
    additionalProperties: false,
  },
  handler: async ({ timezone, target_date: targetDate } = {}) => getDateTimeInfo({ timezone, targetDate }),
};
