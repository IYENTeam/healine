const assert = require('node:assert/strict');
const test = require('node:test');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const reader = import('../scripts/weekly-sleep-briefing.mjs');
const input = { calendarId: 'fixture@example.invalid', accessToken: 'fixture-token' };

function daily(date, data) {
  const body = { schema: 'healine.calendar.v1', kind: 'day', timezone: 'Asia/Seoul', date, ...data };
  return {
    start: { date },
    description: `[HEALINE_DATA_V1]\n${JSON.stringify(body)}\n[/HEALINE_DATA_V1]\n[healine-day:${date}]`,
  };
}

function response(items, nextPageToken, accessRole = 'reader') {
  return { ok: true, json: async () => ({ accessRole, items, nextPageToken }) };
}

function sleep(date, start, score) {
  return { sleep: {
    start, end: `${date}T07:00:00+09:00`,
    intervalMinutesIncludingAwake: (Date.parse(`${date}T07:00:00+09:00`) - Date.parse(start)) / 60_000,
    polarScore: score,
  } };
}

test('reads two scoped KST weeks, follows pagination, and reports only aggregate metrics', async () => {
  const { readWeeklySleep } = await reader;
  const calls = [];
  const pages = [
    response([
      daily('2026-11-18', sleep('2026-11-18', '2026-11-18T00:10:00+09:00', 99)),
      daily('2026-11-19', sleep('2026-11-19', '2026-11-18T23:50:00+09:00', 70)),
    ], 'page2'),
    response([daily('2026-11-20', {
      ...sleep('2026-11-20', '2026-11-20T00:10:00+09:00', 80),
      recovery: { date: '2026-11-20', rmssdMs: 42 }, privateNote: 'not-for-output',
    })]),
    response([
      daily('2026-11-26', { sleep: null, sleepAccess: 'error' }),
      daily('2026-11-27', { sleep: null, wear: { noContactMinutes: 1440 } }),
      daily('2026-12-02', { ...sleep('2026-12-02', '2026-12-02T00:00:00+09:00', null),
        recovery: { date: '2026-12-01', rmssdMs: 99 } }),
      daily('2026-12-03', { sleep: null, sleepAccess: 'error' }),
    ]),
  ];
  const [first, second] = await readWeeklySleep({ ...input, fetchPage: async (url, options) => {
    const request = new URL(url);
    assert.equal(request.origin, 'https://www.googleapis.com');
    assert.equal(request.pathname, '/calendar/v3/calendars/fixture%40example.invalid/events');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.equal(request.searchParams.get('q'), 'healine-day');
    calls.push(request.searchParams);
    return pages.shift();
  } });
  assert.deepEqual(calls.map(query => [query.get('timeMin'), query.get('timeMax'), query.get('pageToken')]), [
    ['2026-11-19T00:00:00+09:00', '2026-11-26T00:00:00+09:00', null],
    ['2026-11-19T00:00:00+09:00', '2026-11-26T00:00:00+09:00', 'page2'],
    ['2026-11-26T00:00:00+09:00', '2026-12-03T00:00:00+09:00', null],
  ]);
  assert.equal(first.validSleepDays, 2);
  assert.deepEqual(first.sleepScore, { count: 2, median: 75 });
  assert.deepEqual(first.bedtimeKst, { count: 2, median: '00:00' });
  assert.deepEqual(first.wakeKst, { count: 2, median: '07:00' });
  assert.deepEqual(first.nightlyHrvMs, { count: 1, median: 42 });
  assert.deepEqual(first.totalSleepMinutes, { count: 0, median: null });
  assert.deepEqual(second.missing, { '2026-11-26': 'unknown', '2026-11-27': 'unknown' });
  assert.equal(second.validSleepDays, 1);
  assert.equal(second.sleepScore.count, 0);
  assert.equal(second.nightlyHrvMs.count, 0);
  assert.ok(!JSON.stringify(first).includes('not-for-output'));
});

test('duplicate or malformed daily records and dates without daily events stay unverified', async () => {
  const { readWeeklySleep } = await reader;
  const entry = daily('2026-11-19', sleep('2026-11-19', '2026-11-19T00:00:00+09:00', 80));
  const broken = { start: { date: '2026-11-20' }, description: '[healine-day:2026-11-20]' };
  const [first] = await readWeeklySleep({ ...input, fetchPage: async () => response([entry, entry, broken]) });
  assert.equal(first.validSleepDays, 0);
  assert.equal(first.unverifiedDates.length, 7);
  assert.deepEqual(first.missing, {});
});

test('only explicit null is missing; malformed and absent sleep fields stay unverified', async () => {
  const { readWeeklySleep } = await reader;
  const [first] = await readWeeklySleep({ ...input, fetchPage: async () => response([
    daily('2026-11-19', { sleep: null }),
    daily('2026-11-20', { sleep: { start: 'invalid', end: '2026-11-20T07:00:00+09:00',
      intervalMinutesIncludingAwake: 420 } }),
    daily('2026-11-21', {}),
    daily('2026-11-22', { sleep: { ...sleep('2026-11-22', '2026-11-22T00:00:00+09:00', 88).sleep,
      intervalMinutesIncludingAwake: 1 } }),
  ]) });
  assert.deepEqual(first.missing, { '2026-11-19': 'unknown' });
  assert.deepEqual(first.unverifiedDates, ['2026-11-20', '2026-11-21', '2026-11-22',
    '2026-11-23', '2026-11-24', '2026-11-25']);
  assert.equal(first.validSleepDays, 0);
});

test('search hits without the exact date marker are not accepted as daily summaries', async () => {
  const { readWeeklySleep } = await reader;
  const mismatched = daily('2026-11-19', { sleep: null });
  mismatched.description = mismatched.description.replace('[healine-day:2026-11-19]', '[healine-day:2026-11-20]');
  const falsePositive = daily('2026-11-20', { sleep: null });
  falsePositive.description = falsePositive.description.replace('[healine-day:2026-11-20]', 'note: healine-day');
  const [first] = await readWeeklySleep({ ...input, fetchPage: async () => response([mismatched, falsePositive]) });
  assert.deepEqual(first.missing, {});
  assert.equal(first.unverifiedDates.length, 7);
});

test('rejects non-reader access, failed requests, and looping pages without returning a partial summary', async () => {
  const { readWeeklySleep } = await reader;
  await assert.rejects(readWeeklySleep({ ...input, fetchPage: async () => response([], undefined, 'writer') }), /read-only/);
  let calls = 0;
  await assert.rejects(readWeeklySleep({ ...input, fetchPage: async () => {
    if (++calls === 1) return response([]);
    throw new Error('private request context');
  } }), { message: 'Calendar read failed; no summary produced' });
  assert.equal(calls, 2);
  await assert.rejects(readWeeklySleep({ ...input, fetchPage: async () => response([], 'repeat') }), /pagination incomplete/);
});

test('CLI does not read token files or emit a summary before share confirmation', () => {
  const script = join(__dirname, '../scripts/weekly-sleep-briefing.mjs');
  const result = spawnSync(process.execPath, [script], { env: {}, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /Check share confirmation/);
});
