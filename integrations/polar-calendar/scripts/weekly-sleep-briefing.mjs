import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const WEEKS = [
  ['2026-11-19', '2026-11-26'],
  ['2026-11-26', '2026-12-03'],
];
const OFFSET = '+09:00';
const DAY = 86_400_000;
const DAILY_MARKER = 'healine-day';
const PROJECTION = 'nextPageToken,accessRole,items(start/date,description)';

function datesIn([start, end]) {
  const dates = [];
  for (let ms = Date.parse(start); ms < Date.parse(end); ms += DAY) {
    dates.push(new Date(ms).toISOString().slice(0, 10));
  }
  return dates;
}

function parseDaily(event, dates) {
  const date = event?.start?.date;
  if (!dates.includes(date) || typeof event.description !== 'string') return null;
  if (!event.description.split(/\r?\n/).includes(`[${DAILY_MARKER}:${date}]`)) return null;
  const block = event.description.match(/\[HEALINE_DATA_V1\]\r?\n([^\r\n]+)\r?\n\[\/HEALINE_DATA_V1\]/);
  if (!block) return { date, data: null };
  try {
    const data = JSON.parse(block[1]);
    return {
      date,
      data: data?.schema === 'healine.calendar.v1' && data.kind === 'day' &&
        data.date === date && data.timezone === 'Asia/Seoul' ? data : null,
    };
  } catch {
    return { date, data: null };
  }
}

function minuteOfDay(ms) {
  const kst = new Date(ms + 9 * 3_600_000);
  return kst.getUTCHours() * 60 + kst.getUTCMinutes();
}

function clock(minutes) {
  const day = ((minutes % 1440) + 1440) % 1440;
  return `${String(Math.floor(day / 60)).padStart(2, '0')}:${String(day % 60).padStart(2, '0')}`;
}

function median(values, format = value => Math.round(value * 10) / 10) {
  const sorted = values.slice().sort((a, b) => a - b);
  const above = Math.floor(sorted.length / 2);
  const below = Math.floor((sorted.length - 1) / 2);
  return { count: sorted.length, median: sorted.length ? format((sorted[below] + sorted[above]) / 2) : null };
}

function hasReadableSleepInterval(sleep) {
  if (typeof sleep?.start !== 'string' || typeof sleep.end !== 'string') return false;
  const minutes = Math.round((Date.parse(sleep.end) - Date.parse(sleep.start)) / 60_000);
  return minutes > 0 && sleep.intervalMinutesIncludingAwake === minutes;
}

function summarize(week, dates, byDate) {
  const score = [], interval = [], bedtime = [], wake = [], hrv = [];
  const missing = {}, unverifiedDates = [];
  for (const date of dates) {
    const daily = byDate.get(date);
    const sleep = daily?.sleep;
    if (sleep === null) {
      // sleepAccess describes a fetch batch, not why this date has no usable sleep.
      missing[date] = 'unknown';
    } else if (!hasReadableSleepInterval(sleep)) {
      unverifiedDates.push(date);
    } else {
      interval.push(sleep.intervalMinutesIncludingAwake);
      // Unwrap at noon so 23:59 and 00:01 are neighbors in the median.
      const minute = minuteOfDay(Date.parse(sleep.start));
      bedtime.push(minute < 720 ? minute + 1440 : minute);
      wake.push(minuteOfDay(Date.parse(sleep.end)));
      if (Number.isFinite(sleep.polarScore) && sleep.polarScore >= 1 && sleep.polarScore <= 100) {
        score.push(sleep.polarScore);
      }
    }
    if (daily?.recovery?.date === date && Number.isFinite(daily.recovery.rmssdMs) && daily.recovery.rmssdMs > 0) {
      hrv.push(daily.recovery.rmssdMs);
    }
  }
  return {
    start: week[0], endExclusive: week[1], validSleepDays: interval.length,
    sleepScore: median(score), sleepIntervalMinutesIncludingAwake: median(interval),
    totalSleepMinutes: { count: 0, median: null },
    bedtimeKst: median(bedtime, value => clock(Math.round(value))),
    wakeKst: median(wake, value => clock(Math.round(value))),
    nightlyHrvMs: median(hrv), missing, unverifiedDates,
  };
}

export async function readWeeklySleep({ calendarId, accessToken, fetchPage = fetch }) {
  if (typeof calendarId !== 'string' || !/^[a-z\d._%+@-]+$/i.test(calendarId) ||
      calendarId.toLowerCase() === 'primary' || !/^[\w.~+/-]+=*$/.test(accessToken ?? '')) {
    throw new Error('Explicit calendar ID and temporary read-only access token required');
  }
  const results = [];
  for (const week of WEEKS) {
    const dates = datesIn(week);
    const byDate = new Map();
    const url = new URL(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`);
    url.search = new URLSearchParams({
      timeMin: `${week[0]}T00:00:00${OFFSET}`, timeMax: `${week[1]}T00:00:00${OFFSET}`,
      timeZone: 'Asia/Seoul', q: DAILY_MARKER, showDeleted: 'false', fields: PROJECTION, maxResults: '250',
    }).toString();
    const seen = new Set();
    for (;;) {
      let page;
      try {
        const response = await fetchPage(url.toString(), {
          method: 'GET', headers: { Authorization: `Bearer ${accessToken}` },
          redirect: 'error', signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error();
        page = await response.json();
      } catch {
        throw new Error('Calendar read failed; no summary produced');
      }
      if (page?.accessRole !== 'reader' || (page.items !== undefined && !Array.isArray(page.items))) {
        throw new Error('Expected a shared read-only calendar response');
      }
      for (const event of page.items ?? []) {
        const row = parseDaily(event, dates);
        if (row) byDate.set(row.date, byDate.has(row.date) ? null : row.data);
      }
      if (page.nextPageToken === undefined) break;
      if (typeof page.nextPageToken !== 'string' || !page.nextPageToken ||
          seen.has(page.nextPageToken) || seen.size >= 20) {
        throw new Error('Calendar pagination incomplete; no summary produced');
      }
      seen.add(page.nextPageToken);
      url.searchParams.set('pageToken', page.nextPageToken);
    }
    results.push(summarize(week, dates, byDate));
  }
  return results;
}

async function main() {
  if (process.env.HEALINE_IYEN48_SHARE_CONFIRMED !== '1') {
    throw new Error('Calendar sharing has not been confirmed');
  }
  const accessToken = (await readFile(process.env.HEALINE_CALENDAR_TOKEN_FILE, 'utf8')).trim();
  const result = await readWeeklySleep({ calendarId: process.env.HEALINE_CALENDAR_ID, accessToken });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    process.stderr.write('Weekly sleep briefing stopped. Check share confirmation, read-only access, and Calendar API availability.\n');
    process.exitCode = 1;
  });
}
