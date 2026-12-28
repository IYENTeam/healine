const assert = require('node:assert/strict');
const test = require('node:test');
const { load } = require('./helpers');
const { context: c } = load();
const start = Date.parse('2026-09-17T14:00:00+09:00');
function baseline() {
  return { version: 3, days: Object.fromEntries(Array.from({length: 7}, (_, i) =>
    ['2026-09-' + (10 + i), [0,15,30,45].map(m => [840+m, 66+i%2, 1.2, 0, 0, 1.2, 0])])) };
}
function input(overrides = {}) {
  return {
    windowStartMs: start, windowEndMs: start + 900000,
    heartRateSamples: [1, 6, 11].map(m => ({timestampMs: start + m * 60000, heartRate: 66})),
    metSamples: Array.from({length: 45}, (_, i) => ({timestampMs: start + (i - 30) * 60000, met: 1.2})),
    stepSamples: Array.from({length:15}, (_,i)=>({timestampMs:start+i*60000,steps:0})), baseline: baseline(), ...overrides
  };
}
test('observations have no invented stress score or confidence percentage', () => {
  const r = c.evaluateHealineWindow_(input());
  assert.equal(r.status, 'CONTEXT_MATCHED');
  assert.equal(r.baseline.days, 7);
  assert.equal(r.steps, 0);
  assert.equal('score' in r, false);
  assert.equal('confidence' in r, false);
});
test('nightly recovery cannot change daytime heart rate classification', () => {
  const a = c.evaluateHealineWindow_(input({nightlyRecharge: {recoveryIndicator: 1}}));
  const b = c.evaluateHealineWindow_(input({nightlyRecharge: {recoveryIndicator: 6}}));
  assert.deepEqual(a, b);
});
test('higher HR is described only relative to adequate prior quiet observations', () => {
  const r = c.evaluateHealineWindow_(input({heartRateSamples: [1, 6, 11].map(m => ({timestampMs: start + m * 60000, heartRate: 84}))}));
  assert.equal(r.status, 'ABOVE_USUAL');
  assert.equal(r.heartRateDelta, 18);
});
test('missing or sparse movement context never means resting or calm', () => {
  for (const metSamples of [[], [{timestampMs: start, met: 1.1}]]) {
    const r = c.evaluateHealineWindow_(input({metSamples}));
    assert.equal(r.status, 'PARTIAL');
    assert.equal(r.baseline, null);
  }
});
test('null, blank, sentinel and duplicate heart rate data cannot establish confidence', () => {
  const r = c.evaluateHealineWindow_(input({heartRateSamples: [null, '', ' ', 0, 255, 65, 65].map(v => ({timestampMs: start, heartRate: v}))}));
  assert.equal(r.heartRateSampleCount, 1);
  assert.equal(r.status, 'PARTIAL');
});
test('substantially different recent activity and known sleep cannot use a resting reference', () => {
  const data = input();
  data.metSamples.slice(0,30).forEach(s=>s.met=4);
  assert.equal(c.evaluateHealineWindow_(data).baseline, null);
  assert.equal(c.evaluateHealineWindow_(input({sleeps: [{startMs: start - 3600000, endMs: start + 3600000}]})).status, 'SLEEP_RECORDED');
});
test('a single high MET sample counts one recorded minute, not a whole quarter hour', () => {
  const r = c.evaluateHealineWindow_(input({metSamples: [{timestampMs: start, met: 3}]}));
  const day = c.buildDailySummary_('2026-09-17', [r], {});
  assert.equal(day.activeMinutes, 1);
});
test('same-day and future measurements cannot leak into the personal baseline', () => {
  const b = baseline();
  b.days['2026-09-17'] = [[840, 200, 1.2, 0, 0, 1.2, 0]];
  b.days['2026-09-18'] = [[840, 210, 1.2, 0, 0, 1.2, 0]];
  const resolved = c.resolveBaseline_(b, start, c.evaluateHealineWindow_(input({baseline:null})));
  assert.equal(resolved.median, 66);
  assert.equal(resolved.days, 7);
});
test('old baselines and a few samples never fall back to a made-up resting HR', () => {
  for (const b of [null, {global: 60, hours: {14: 60}}, {version: 2, days: {'2026-09-16': [[14, 60, 12]]}}]) {
    assert.equal(c.evaluateHealineWindow_(input({baseline: b, fallbackRestingHeartRate: 60})).status, 'BUILDING_BASELINE');
  }
});
test('outdated baseline does not silently remain usable', () => {
  const b = {version: 2, days: Object.fromEntries([1,2,3,4,5].map(n => ['2026-09-0'+n, [[14,66,4]]]))};
  assert.equal(c.resolveBaseline_(b, start, c.evaluateHealineWindow_(input({baseline:null}))), null);
});
test('recovery belongs to the matching date, missing is not zero', () => {
  const day = c.buildDailySummary_('2026-09-17', [], {nightlyRecharges: [{sleepResultDate: '2026-09-16', recoveryIndicator: 1}]});
  assert.equal(day.nightly, null);
  assert.equal(day.recoveryIndicator, null);
  assert.equal(day.steps, null);
});
test('separated high windows do not produce a sustained elevation message', () => {
  const rows = ['ABOVE_USUAL', 'PARTIAL', 'ABOVE_USUAL', 'LOW_MOVEMENT'].map((status, i) =>
    ({...c.evaluateHealineWindow_(input()), status, startMs: start + i*900000, endMs: start+(i+1)*900000}));
  const hour = c.buildHourlyObservations_(rows)[0];
  assert.equal(hour.elevatedMinutes, 15);
  assert.ok(!c.hourlyTitle_(hour).includes('↑'));
});
test('hours mostly inside Polar sleep are titled as sleep even with stray MET samples', () => {
  const row = (status, i, extra = {}) =>
    ({...c.evaluateHealineWindow_(input()), status, baseline: null, startMs: start + i*900000, endMs: start+(i+1)*900000, ...extra});
  const sleepy = c.buildHourlyObservations_(['SLEEP_RECORDED','SLEEP_RECORDED','SLEEP_RECORDED','PARTIAL']
    .map((s, i) => row(s, i, {activeMinutes: i === 0 ? 1 : 0})))[0];
  assert.equal(sleepy.sleepMinutes, 45);
  const training = c.buildHourlyObservations_(['ACTIVE','WORKOUT_RECORDED','WORKOUT_RECORDED','WORKOUT_RECORDED']
    .map((s, i) => row(s, i, {steps: 200, workoutMinutes: s === 'WORKOUT_RECORDED' ? 15 : 0})))[0];
  assert.equal(training.workoutMinutes, 45);
  assert.match(c.hourlyTitle_(training), /^🏋️ 운동 중 기록/);
  assert.match(c.hourlyTitle_(sleepy), /^😴 수면 중 기록 · 66 bpm/);
  assert.match(c.compactHourlyDescription_(sleepy), /14:00 · 심박 66 bpm · Polar 수면 구간/);
  const edge = c.buildHourlyObservations_(['SLEEP_RECORDED','PARTIAL','PARTIAL','PARTIAL'].map((s, i) => row(s, i)))[0];
  assert.ok(!c.hourlyTitle_(edge).startsWith('😴'));
});
test('workout minutes follow the Polar session even when heart rate is unreceived', () => {
  // 11/29: workout 11:29-12:29 KST, the 11:30-12:00 quarters had no 24/7 HR (NO_DATA).
  const workouts = [{startMs: start + 29 * 60000, endMs: start + 89 * 60000}];
  const rows = [0, 1, 2, 3].map(i => c.evaluateHealineWindow_(input({
    windowStartMs: start + i * 900000, windowEndMs: start + (i + 1) * 900000,
    heartRateSamples: i < 2 ? input().heartRateSamples.map(s => ({...s, timestampMs: s.timestampMs + i * 900000})) : [],
    workouts})));
  assert.equal(rows[2].status, 'NO_DATA');
  assert.deepEqual(rows.map(r => r.workoutMinutes), [0, 1, 15, 15]);
  const hour = c.buildHourlyObservations_(rows)[0];
  assert.equal(hour.workoutMinutes, 31);
  assert.match(c.hourlyTitle_(hour), /^🏋️ 운동 중 기록/);
});
test('hours without 24/7 heart rate show the labeled Polar session heart rate instead', () => {
  // 12/28: strength workout 16:37-18:02 averaged 114 bpm, but the 17:00 hour had no 24/7 HR at all.
  const workout = {id: 'strength', startMs: start - 23 * 60000, endMs: start + 62 * 60000, heartRateAvgBpm: 114, heartRateMaxBpm: 155};
  const build = (workouts, samples = []) => c.buildHourlyObservations_([0, 1, 2, 3].map(i => c.evaluateHealineWindow_(input({
    windowStartMs: start + i * 900000, windowEndMs: start + (i + 1) * 900000, heartRateSamples: samples, workouts,
    stepSamples: [{timestampMs: start + i * 900000, steps: 111}]}))))[0];
  const hour = build([workout]);
  assert.equal(c.hourlyTitle_(hour), '🏋️ 운동 중 기록 · 운동 평균 114 bpm · 444보');
  assert.equal(hour.medianHeartRate, null);
  for (const text of [c.hourlyDescription_(hour), c.compactHourlyDescription_(hour)]) {
    assert.equal(text.split('심박: 평균 114 · 최대 155 bpm (운동 전체 값').length, 2);
  }
  assert.equal(JSON.stringify(c.hourlyCalendarData_(hour).workoutSessionHeartRate), '[{"workoutId":"strength","avgBpm":114,"maxBpm":155}]');
  const covered = build([workout], [0, 1, 2, 3].map(i => ({timestampMs: start + i * 900000 + 60000, heartRate: 120})));
  assert.equal(c.hourlyTitle_(covered), '🏋️ 운동 중 기록 · 120 bpm · 444보');
  assert.equal(c.hourlyCalendarData_(covered).workoutSessionHeartRate, undefined);
  assert.equal(c.hourlyTitle_(build([{...workout, heartRateAvgBpm: null}])), '🏋️ 운동 중 기록 · 444보');
});
test('baseline stores activity features in per-day properties and reloads losslessly', () => {
  const data = {heartRateSamples: [], metSamples: [], stepSamples: []};
  for (let d = 10; d <= 16; d++) {
    const t = Date.parse(`2026-09-${d}T13:30:00+09:00`);
    for (let m = 0; m < 90; m++) { data.metSamples.push({timestampMs:t+m*60000,met:1.1}); data.stepSamples.push({timestampMs:t+m*60000,steps:0}); }
    for (let m = 0; m < 90; m+=5) data.heartRateSamples.push({timestampMs:t+m*60000,heartRate:66});
  }
  const b = c.buildBaseline_(data, '2026-09-10', '2026-09-17');
  assert.equal(Object.keys(b.days).length, 7);
  assert.equal(c.resolveBaseline_(b, start, c.evaluateHealineWindow_(input({baseline:null}))).median, 66);
  c.saveBaseline_(b);
  assert.equal(JSON.stringify(c.getBaseline_().days),JSON.stringify(b.days));
  assert.ok(Object.values(b.days).every(day=>JSON.stringify(day).length < 8500));
});

test('nighttime observations do not turn sleeping heart rates into a daytime reference', () => {
  const shift=10*3600000;
  const data=input();
  data.windowStartMs-=shift;data.windowEndMs-=shift;
  data.heartRateSamples.forEach(s=>s.timestampMs-=shift);
  data.metSamples.forEach(s=>s.timestampMs-=shift);
  data.stepSamples.forEach(s=>s.timestampMs-=shift);
  assert.equal(c.evaluateHealineWindow_(data).status,'NIGHT_OBSERVATION');
  assert.equal(c.evaluateHealineWindow_(data).isQuiet,false);
});

test('minute exports retain sample extrema and zero steps without filling gaps or double counting', () => {
  const r = c.evaluateHealineWindow_(input({
    heartRateSamples: [
      {timestampMs:start+10000,heartRate:60}, {timestampMs:start+40000,heartRate:100},
      {timestampMs:start+40000,heartRate:100}, {timestampMs:start+121000,heartRate:80},
      {timestampMs:start+900000,heartRate:200}, {timestampMs:start+180000,heartRate:null}
    ],
    metSamples: [{timestampMs:start,met:1.1}],
    stepSamples: [{timestampMs:start,steps:0}, {timestampMs:start,steps:0}]
  }));
  assert.deepEqual(JSON.parse(JSON.stringify(r.minuteObservations)), [
    [start,80,60,100,2,0,1.1,1], [start+120000,80,80,80,1,null,null,0]
  ]);
  assert.equal(r.heartRateSampleCount,3);
  assert.equal(r.firstHeartRateAt,start+10000);
  assert.equal(r.lastHeartRateAt,start+121000);
  assert.equal(r.stepMinutes,1);
  assert.equal(r.maxMet,1.1);
});

test('missing step context and missing recent activity cannot establish a comparison', () => {
  assert.equal(c.evaluateHealineWindow_(input({stepSamples:[]})).baseline,null);
  const recentMissing=input();recentMissing.metSamples=recentMissing.metSamples.filter(s=>s.timestampMs>=start);
  assert.equal(c.evaluateHealineWindow_(recentMissing).comparisonReason,'recent_activity_coverage');
});

test('recent movement can match the same movement context but never a dissimilar context', () => {
  const data=input();data.metSamples.slice(0,10).forEach(s=>s.met=3);
  assert.equal(c.evaluateHealineWindow_(data).baseline,null);
  Object.values(data.baseline.days).forEach(rows=>rows.forEach(r=>{r[5]=1.8;r[6]=10;}));
  const result=c.evaluateHealineWindow_(data);
  assert.equal(result.status,'CONTEXT_MATCHED');assert.equal(result.recentActivity,true);
  assert.equal(result.baseline.days,7);
});

test('known daytime sleep is excluded when rebuilding reference data', () => {
  const data=input();
  const from='2026-09-17',to='2026-09-18';
  data.sleeps=[{startMs:start-60000,endMs:start+900000}];
  const b=c.buildBaseline_(data,from,to);
  assert.equal(Object.keys(b.days).length,0);
});

test('overnight personal reference excludes same-day and future nights and does not invent a baseline', () => {
  const history=Array.from({length:7},(_,i)=>({sleepResultDate:'2026-09-'+(10+i),meanNightlyRecoveryRmssd:40,meanNightlyRecoveryRri:1000}));
  const current={sleepResultDate:'2026-09-17',meanNightlyRecoveryRmssd:30,meanNightlyRecoveryRri:900};
  history.push(current,{sleepResultDate:'2026-09-18',meanNightlyRecoveryRmssd:500,meanNightlyRecoveryRri:300});
  const r=c.compareNightlyHistory_('2026-09-17',current,history);
  assert.equal(r.nights,7);assert.equal(r.rmssdChangePercent,-25);assert.equal(r.heartRateChangeBpm,6.7);
  assert.equal(c.compareNightlyHistory_('2026-09-17',current,history.slice(0,2)),null);
});

test('missing recovery names an overnight with no or sparse heart rate, but not a mostly received night', () => {
  const night = Date.parse('2026-09-17T00:00:00+09:00');
  const rows = Array.from({length: 24}, (_, i) => ({startMs: night + i * 900000, heartRateSampleCount: 0}));
  const empty = c.buildDailySummary_('2026-09-17', rows, {});
  assert.deepEqual({...empty.overnightHeartRate}, {fromHour: 0, toHour: 6, windows: 24, heartRateWindows: 0, steps: null});
  assert.match(empty.guidance, /00–06시 15분 구간 24개에 심박이 한 번도/);
  rows[3].heartRateSampleCount = 5;
  const partial = c.buildDailySummary_('2026-09-17', rows, {});
  assert.equal(partial.overnightHeartRate.heartRateWindows, 1);
  assert.match(partial.guidance, /00–06시 15분 구간 24개 중 심박이 들어온 구간은 1개뿐/);
  for (let i = 4; i < 9; i++) rows[i].heartRateSampleCount = 5;
  assert.match(c.buildDailySummary_('2026-09-17', rows, {}).guidance, /구간은 6개뿐/);
  rows[9].heartRateSampleCount = 5;
  assert.doesNotMatch(c.buildDailySummary_('2026-09-17', rows, {}).guidance, /00–06시/);
  assert.equal(c.buildDailySummary_('2026-09-17', [], {}).overnightHeartRate, null);
  const day = Array.from({length: 96}, (_, i) => ({startMs: night + i * 900000, heartRateSampleCount: 0}));
  const silent = c.buildDailySummary_('2026-09-17', day, {});
  assert.match(silent.guidance, /하루 15분 구간 96개 전체에 심박이 한 번도/);
  assert.doesNotMatch(silent.guidance, /00–06시/);
  day[50].heartRateSampleCount = 3;
  assert.match(c.buildDailySummary_('2026-09-17', day, {}).guidance, /00–06시 15분 구간 24개/);
});

test('missing recovery names overnight steps when heart rate arrived all night', () => {
  const night = Date.parse('2026-12-25T00:00:00+09:00');
  const rows = Array.from({length: 24}, (_, i) => ({startMs: night + i * 900000, heartRateSampleCount: 5, steps: i < 20 ? 60 : null}));
  const awake = c.buildDailySummary_('2026-12-25', rows, {nowMs: night + 2 * 86400000});
  assert.equal(awake.overnightHeartRate.steps, 1200);
  assert.match(awake.guidance, /00–06시에 심박과 함께 걸음 1200보/);
  rows.forEach((r) => { r.steps = 20; });
  assert.doesNotMatch(c.buildDailySummary_('2026-12-25', rows, {}).guidance, /걸음/);
  rows.forEach((r) => { r.steps = null; });
  const unknown = c.buildDailySummary_('2026-12-25', rows, {});
  assert.equal(unknown.overnightHeartRate.steps, null);
  assert.doesNotMatch(unknown.guidance, /걸음/);
});

test('missing recovery reads as unreceived once the day has ended', () => {
  const end = Date.parse('2026-09-18T00:00:00+09:00');
  const open = c.buildDailySummary_('2026-09-17', [], {nowMs: end - 1});
  assert.equal(open.recoveryLabel, '아직 없음');
  assert.match(open.guidance, /^오늘 날짜의 회복 기록이 아직 없습니다/);
  const closed = c.buildDailySummary_('2026-09-17', [], {nowMs: end});
  assert.equal(closed.recoveryLabel, '미수신');
  assert.match(closed.guidance, /하루가 끝날 때까지 수신되지 않았습니다/);
  assert.equal(c.buildDailySummary_('2026-09-17', [], {nowMs: end, nightlyRecharges: [{sleepResultDate: '2026-09-17', recoveryIndicator: 4}]}).recoveryLabel, '보통');
});

test('unknown skin contact is split by whether heart rate still arrived', () => {
  const rows = [
    { heartRateSampleCount: 12, wear: { contactMinutes: 0, noContactMinutes: 0, unknownMinutes: 15 } },
    { heartRateSampleCount: 0, wear: { contactMinutes: 0, noContactMinutes: 0, unknownMinutes: 15 } },
    { heartRateSampleCount: 8, wear: { contactMinutes: 10, noContactMinutes: 0, unknownMinutes: 5 } },
    { heartRateSampleCount: 5, wear: null }
  ];
  const w = c.sumWear_(rows);
  assert.equal(w.quarters, 3);
  assert.equal(w.unknownMinutes, 35);
  assert.equal(w.unknownWithHeartRateMinutes, 20);
  const line = c.measurementLines_({ wear: w }).find(l => l.startsWith('착용('));
  assert.ok(line.includes('확인 불가 35분 (그중 심박 수신 20분)'), line);
  const none = c.measurementLines_({ wear: { contactMinutes: 15, noContactMinutes: 0, unknownMinutes: 0, unknownWithHeartRateMinutes: 0 } }).find(l => l.startsWith('착용('));
  assert.ok(!none.includes('그중 심박 수신'), none);
  const all = c.measurementLines_({ wear: { contactMinutes: 550, noContactMinutes: 40, unknownMinutes: 850, unknownWithHeartRateMinutes: 850 } }).find(l => l.startsWith('착용('));
  assert.ok(all.includes('확인 불가 14시간 10분 (전부 심박 수신)'), all);
});

test('contact with no steps and stray heart rate counts as no wear', () => {
  const start = Date.parse('2026-11-22T12:00:00+09:00');
  const data = { skinContacts: [{ startMs: start, endMs: start + 900000, contact: true }] };
  const quarter = extra => c.attachQuarterContext_(Object.assign({ startMs: start, endMs: start + 900000 }, extra), data, {});
  const desk = quarter({ steps: 0, heartRateSampleCount: 3 });
  assert.equal(desk.wear.contactMinutes, 0);
  assert.equal(desk.wear.noContactMinutes, 15);
  assert.equal(desk.wear.strayContactMinutes, 15);
  assert.equal(quarter({ steps: 0, heartRateSampleCount: 14 }).wear.contactMinutes, 15);
  assert.equal(quarter({ steps: 40, heartRateSampleCount: 2 }).wear.contactMinutes, 15);
  assert.equal(quarter({ steps: null, heartRateSampleCount: 0 }).wear.contactMinutes, 15);
  assert.equal(c.sumWear_([Object.assign(desk, { heartRateSampleCount: 3 })]).strayContactMinutes, 15);
  // 12/09 05:00: sparse heart rate during sleep, but ~900 wrist PPI intervals per quarter prove wear.
  const sleeping = c.attachQuarterContext_({ startMs: start, endMs: start + 900000, steps: 0, heartRateSampleCount: 3 },
    data, { [start]: { samples: 905, validIntervals: 900, pairs: 899, rmssdMs: 32 } });
  assert.equal(sleeping.wear.contactMinutes, 15);
  assert.equal(sleeping.wear.strayContactMinutes, 0);
  const fewBeats = c.attachQuarterContext_({ startMs: start, endMs: start + 900000, steps: 0, heartRateSampleCount: 3 },
    data, { [start]: { samples: 20, validIntervals: 20, pairs: 19, rmssdMs: null } });
  assert.equal(fewBeats.wear.strayContactMinutes, 15);
});
