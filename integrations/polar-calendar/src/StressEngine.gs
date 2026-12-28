// Historical filename retained for the existing deployment. No stress score is computed.
function evaluateHealineWindow_(input) {
  var start = input.windowStartMs;
  var end = input.windowEndMs;
  var hr = validSamples_(withinWindow_(input.heartRateSamples || [], start, end), 'heartRate', 30, 220);
  var mets = validSamples_(withinWindow_(input.metSamples || [], start, end), 'met', 0.1, 30);
  var steps = validSamples_(withinWindow_(input.stepSamples || [], start, end), 'steps', 0, 10000);
  var historyStart = start - HEALINE.recentActivityMinutes * 60000;
  var previous = validSamples_(withinWindow_(input.metSamples || [], historyStart, start), 'met', 0.1, 30);
  var metMinutes = coveredMinutes_(mets, start, end);
  var recentMetMinutes = coveredMinutes_(previous, historyStart, start);
  var recentActive = previous.some(function (s) { return s.met >= 2; });
  var workouts = (input.workouts || []).filter(function (w) { return w.startMs < end && w.endMs > start; });
  var result = {
    startMs: start, endMs: end,
    medianHeartRate: hr.length ? round_(median_(hr.map(function (s) { return s.heartRate; })), 1) : null,
    minHeartRate: hr.length ? Math.min.apply(null, hr.map(function (s) { return s.heartRate; })) : null,
    maxHeartRate: hr.length ? Math.max.apply(null, hr.map(function (s) { return s.heartRate; })) : null,
    heartRateSampleCount: hr.length,
    firstHeartRateAt: hr.length ? hr[0].timestampMs : null,
    lastHeartRateAt: hr.length ? Math.max.apply(null, hr.map(function (s) { return s.timestampMs; })) : null,
    averageMet: mets.length ? round_(mean_(mets.map(function (s) { return s.met; })), 2) : null,
    maxMet: mets.length ? Math.max.apply(null, mets.map(function (s) { return s.met; })) : null,
    metMinutes: metMinutes,
    stepMinutes: coveredMinutes_(steps, start, end),
    activeMinutes: coveredMinutes_(mets.filter(function (s) { return s.met >= 2; }), start, end),
    steps: steps.length ? Math.round(steps.reduce(function (sum, s) { return sum + s.steps; }, 0)) : null,
    minuteObservations: buildMinuteObservations_(hr, mets, steps),
    // Polar often streams no 24/7 HR during a workout, so overlap comes from the session, not the HR status.
    workoutMinutes: workoutOverlapMinutes_(workouts, start, end), workouts: workouts,
    status: 'OBSERVED', baseline: null, heartRateDelta: null,
    isQuiet: false, comparisonEligible: false, comparisonReason: null,
    recentActivity: recentActive, recentActivityMetMinutes: recentMetMinutes,
    recentAverageMet: previous.length ? round_(mean_(previous.map(function (r) { return r.met; })), 2) : null,
    recentActiveMinutes: coveredMinutes_(previous.filter(function (r) { return r.met >= 2; }), historyStart, start)
  };
  var fullHr = hr.length >= HEALINE.minimumHeartRateSamples && hr[hr.length - 1].timestampMs - hr[0].timestampMs >= 5 * 60000;
  var fullActivity = metMinutes >= HEALINE.minimumMetMinutes;
  var active = (result.averageMet !== null && result.averageMet >= 2) || result.steps >= 100;
  var sleeping = (input.sleeps || []).some(function (s) { return s.startMs < end && s.endMs > start; });
  var afterExercise = (input.workouts || []).some(function (w) { return w.endMs <= start && w.endMs > historyStart; });
  if (!hr.length) result.status = 'NO_DATA';
  else if (sleeping) result.status = 'SLEEP_RECORDED';
  else if (workouts.length) result.status = 'WORKOUT_RECORDED';
  else if (afterExercise) result.status = 'AFTER_WORKOUT';
  else if (active) result.status = 'ACTIVE';
  else if (!fullHr || !fullActivity || result.stepMinutes < HEALINE.minimumMetMinutes) result.status = 'PARTIAL';
  else if (seoulHourPure_(start) < HEALINE.comparisonStartHour || seoulHourPure_(start) >= HEALINE.comparisonEndHour) {
    result.status = 'NIGHT_OBSERVATION';
  } else if (recentMetMinutes < HEALINE.recentActivityMinutes * 0.8) {
    result.status = 'PARTIAL';
    result.comparisonReason = 'recent_activity_coverage';
  } else {
    // Eligibility means a usable LOW-ACTIVITY observation, not confirmed rest.
    // Recent movement is matched against comparable history, not silently ignored.
    result.comparisonEligible = result.averageMet < 2 && result.steps < 100;
    result.isQuiet = result.averageMet < 1.5 && result.maxMet < 2 && result.steps < 20 && !recentActive;
    if (result.comparisonEligible) {
      result.baseline = resolveBaseline_(input.baseline, start, result);
      result.status = result.baseline ? 'CONTEXT_MATCHED' : 'BUILDING_BASELINE';
      result.comparisonReason = result.baseline ? 'matched_prior_activity' : 'insufficient_matched_history';
      if (result.baseline) {
        result.heartRateDelta = round_(result.medianHeartRate - result.baseline.median, 1);
        if (result.medianHeartRate > result.baseline.upper) result.status = 'ABOVE_USUAL';
      }
    }
  }
  if (!result.comparisonReason) result.comparisonReason = result.status.toLowerCase();
  return result;
}

// Compact observed minute buckets; missing minutes are never interpolated.
// HR distributions describe bpm samples, not beat-to-beat intervals or HRV.
function buildMinuteObservations_(hr, mets, steps) {
  var buckets = {};
  [hr, mets, steps].forEach(function (samples, kind) {
    samples.forEach(function (sample) {
      var minute = Math.floor(sample.timestampMs / 60000) * 60000;
      if (!buckets[minute]) buckets[minute] = [[], [], []];
      buckets[minute][kind].push(sample);
    });
  });
  return Object.keys(buckets).sort().map(function (key) {
    var bucket = buckets[key], heart = bucket[0].map(function (s) { return s.heartRate; });
    return [Number(key), heart.length ? round_(median_(heart), 1) : null,
      heart.length ? Math.min.apply(null, heart) : null, heart.length ? Math.max.apply(null, heart) : null,
      heart.length, bucket[2].length ? Math.round(bucket[2].reduce(function (sum, s) { return sum + s.steps; }, 0)) : null,
      bucket[1].length ? round_(mean_(bucket[1].map(function (s) { return s.met; })), 2) : null,
      bucket[1].length];
  });
}

function validNumber_(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).trim() === '') return null;
  var number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function validSamples_(samples, key, minimum, maximum) {
  var byTime = {};
  samples.forEach(function (sample) {
    var value = validNumber_(sample[key]);
    var timestamp = validNumber_(sample.timestampMs);
    if (value === null || timestamp === null || value < minimum || value > maximum) return;
    // Multiple devices/recordings at the same timestamp must not multiply totals.
    if (!byTime[timestamp] || value > byTime[timestamp][key]) {
      byTime[timestamp] = { timestampMs: timestamp, intervalMs: sample.intervalMs || 60000 };
      byTime[timestamp][key] = value;
    }
  });
  return Object.keys(byTime).map(function (key) { return byTime[key]; })
    .sort(function (a, b) { return a.timestampMs - b.timestampMs; });
}

function coveredMinutes_(samples, start, end) {
  var minutes = {};
  samples.forEach(function (s) {
    var stop = Math.min(end, s.timestampMs + Math.min(s.intervalMs || 60000, 60000));
    for (var time = Math.max(start, s.timestampMs); time < stop; time += 60000) {
      minutes[Math.floor(time / 60000)] = true;
    }
  });
  return Object.keys(minutes).length;
}

function withinWindow_(samples, startMs, endMs) {
  return samples.filter(function (sample) {
    var timestamp = validNumber_(sample.timestampMs);
    return timestamp !== null && timestamp >= startMs && timestamp < endMs;
  });
}

function resolveBaseline_(baseline, timestampMs, context) {
  if (!baseline || baseline.version !== HEALINE.modelVersion || !baseline.days || !context) return null;
  var date = dateKeyPure_(timestampMs);
  var minute = seoulHourPure_(timestampMs) * 60 + new Date(timestampMs).getUTCMinutes();
  var values = [], windowCount = 0, latestDate = '', referenceDates = [];
  Object.keys(baseline.days).sort().forEach(function (day) {
    if (day >= date || localDayStartMs_(date) - localDayStartMs_(day) > HEALINE.baselineDays * 86400000) return;
    var matched = baseline.days[day].filter(function (row) {
      return Math.abs(row[0] - minute) <= 90 && Math.abs(row[2] - context.averageMet) <= 0.35 &&
        (row[3] < 20) === (context.steps < 20) && Math.abs(row[4] - context.activeMinutes) <= 3 &&
        Math.abs(row[5] - context.recentAverageMet) <= 0.5 &&
        Math.abs(row[6] - context.recentActiveMinutes) <= 5;
    });
    if (matched.length) {
      values.push(median_(matched.map(function (row) { return row[1]; })));
      windowCount += matched.length; latestDate = day; referenceDates.push(day);
    }
  });
  if (values.length < HEALINE.baselineMinDays || windowCount < HEALINE.baselineMinWindows ||
      localDayStartMs_(date) - localDayStartMs_(latestDate) > 4 * 86400000) return null;
  var center = median_(values), mad = median_(values.map(function (v) { return Math.abs(v - center); }));
  return {
    median: round_(center, 1),
    upper: round_(Math.max(percentile_(values, 0.9), center + 10, center + 3 * 1.4826 * mad), 1),
    days: values.length, windows: windowCount, dates: referenceDates,
    method: 'activity_context_v3',
    source: '이전 14일 · 시각 ±90분 · 현재와 직전 30분 활동량이 비슷한 기록'
  };
}

function buildHourlyObservations_(windows) {
  var groups = {};
  windows.forEach(function (window) {
    var key = String(Math.floor(window.startMs / 3600000) * 3600000);
    if (!groups[key]) groups[key] = [];
    groups[key].push(window);
  });
  return Object.keys(groups).sort().map(function (key) {
    var rows = groups[key].sort(function (a, b) { return a.startMs - b.startMs; });
    var observed = rows.filter(function (r) { return r.heartRateSampleCount > 0; });
    var streak = 0, longest = 0;
    rows.forEach(function (r) { streak = r.status === 'ABOVE_USUAL' ? streak + 1 : 0; longest = Math.max(longest, streak); });
    var stepRows = rows.filter(function (r) { return r.steps !== null; });
    return {
      startMs: rows[0].startMs, endMs: rows[rows.length - 1].endMs, windows: rows,
      heartRateSampleCount: rows.reduce(function (n, r) { return n + r.heartRateSampleCount; }, 0),
      medianHeartRate: observed.length ? Math.round(median_(observed.map(function (r) { return r.medianHeartRate; }))) : null,
      minHeartRate: observed.length ? Math.min.apply(null, observed.map(function (r) { return r.minHeartRate; })) : null,
      maxHeartRate: observed.length ? Math.max.apply(null, observed.map(function (r) { return r.maxHeartRate; })) : null,
      firstHeartRateAt: observed.length ? observed[0].firstHeartRateAt : null,
      lastHeartRateAt: observed.length ? observed[observed.length - 1].lastHeartRateAt : null,
      steps: stepRows.length ? stepRows.reduce(function (n, r) { return n + r.steps; }, 0) : null,
      activityMinutes: rows.reduce(function (n, r) { return n + r.metMinutes; }, 0),
      stepMinutes: rows.reduce(function (n, r) { return n + r.stepMinutes; }, 0),
      comparedWindows: rows.filter(function (r) { return r.baseline !== null; }).length,
      elevatedWindows: rows.filter(function (r) { return r.status === 'ABOVE_USUAL'; }).length,
      elevatedMinutes: longest * 15,
      activeMinutes: rows.reduce(function (n, r) { return n + r.activeMinutes; }, 0),
      lowMovementMinutes: rows.filter(function (r) { return r.isQuiet; }).length * 15,
      sleepMinutes: rows.filter(function (r) { return r.status === 'SLEEP_RECORDED'; }).length * 15,
      workoutMinutes: rows.reduce(function (n, r) { return n + (r.workoutMinutes || 0); }, 0),
      sessionHeartRateWorkouts: sessionHeartRateWorkouts_(rows),
      wear: sumWear_(rows)
    };
  });
}

// Workouts whose Polar session has the heart rate that the 24/7 stream left out of these quarters.
function sessionHeartRateWorkouts_(rows) {
  return rows.reduce(function (found, row) {
    if (row.heartRateSampleCount > 0) return found;
    return found.concat((row.workouts || []).filter(function (w) {
      return positiveNumber_(w.heartRateAvgBpm) !== null && found.indexOf(w) < 0;
    }));
  }, []);
}

function workoutOverlapMinutes_(workouts, start, end) {
  var covered = 0, cursor = start;
  workouts.slice().sort(function (a, b) { return a.startMs - b.startMs; }).forEach(function (w) {
    var from = Math.max(cursor, w.startMs), to = Math.min(end, w.endMs);
    if (to > from) { covered += to - from; cursor = to; }
  });
  return Math.round(covered / 60000);
}

// Skin contact distinguishes "not worn" from "worn but unreceived". Without contact data both stay unknown.
function contactMinutes_(intervals, start, end, contact) {
  var ms = 0;
  intervals.forEach(function (i) {
    if (i.contact === contact) ms += Math.max(0, Math.min(end, i.endMs) - Math.max(start, i.startMs));
  });
  return Math.min(Math.round((end - start) / 60000), Math.round(ms / 60000));
}

// Worn quarters report heart rate about once a minute; fewer than this in 15 minutes is too sparse to count as wear.
var SPARSE_CONTACT_MAX_HR_SAMPLES = 5;
// Beat-to-beat intervals are only measured on the wrist; about a minute of them proves wear even when heart-rate samples are sparse.
var WORN_MIN_PPI_INTERVALS = 60;

function attachQuarterContext_(row, data, ppiByStart) {
  var contacts = data.skinContacts || [];
  var ppi = ppiByStart[row.startMs];
  if (contacts.length) {
    var worn = contactMinutes_(contacts, row.startMs, row.endMs, true);
    var off = Math.min(15 - worn, contactMinutes_(contacts, row.startMs, row.endMs, false));
    // A watch left on a desk can still flag contact with a few stray heart-rate samples; with no steps that is not wear.
    var stray = worn > 0 && row.steps === 0 && row.heartRateSampleCount < SPARSE_CONTACT_MAX_HR_SAMPLES &&
      !(ppi && ppi.validIntervals >= WORN_MIN_PPI_INTERVALS) ? worn : 0;
    row.wear = { contactMinutes: worn - stray, noContactMinutes: off + stray, unknownMinutes: 15 - worn - off,
      strayContactMinutes: stray };
  } else {
    row.wear = null;
  }
  row.ppi = ppi ? { samples: ppi.samples, validIntervals: ppi.validIntervals, pairs: ppi.pairs, rmssdMs: ppi.rmssdMs } : null;
  return row;
}

function sumWear_(rows) {
  var known = rows.filter(function (r) { return r.wear; });
  if (!known.length) return null;
  return ['contactMinutes', 'noContactMinutes', 'unknownMinutes', 'strayContactMinutes'].reduce(function (total, key) {
    total[key] = known.reduce(function (n, r) { return n + r.wear[key]; }, 0);
    return total;
  }, {
    quarters: known.length,
    // Unknown contact while heart rate still arrived: the watch was likely on the wrist, only contact was unreported.
    unknownWithHeartRateMinutes: known.reduce(function (n, r) { return n + (r.heartRateSampleCount > 0 ? r.wear.unknownMinutes : 0); }, 0)
  });
}

function summarizePpi_(rows) {
  var recorded = rows.filter(function (r) { return r.ppi; });
  if (!recorded.length) return null;
  var rmssd = recorded.filter(function (r) { return r.ppi.rmssdMs !== null; }).map(function (r) { return r.ppi.rmssdMs; });
  return { recordedQuarters: recorded.length, rmssdQuarters: rmssd.length,
    medianRmssdMs: rmssd.length ? round_(median_(rmssd), 1) : null,
    validIntervals: recorded.reduce(function (n, r) { return n + r.ppi.validIntervals; }, 0) };
}

function summarizeOvernightHeartRate_(rows) {
  var night = rows.filter(function (r) { return seoulHourPure_(r.startMs) < 6; });
  if (!night.length) return null;
  var stepped = night.filter(function (r) { return r.steps !== null && r.steps !== undefined; });
  return { fromHour: 0, toHour: 6, windows: night.length,
    heartRateWindows: night.filter(function (r) { return r.heartRateSampleCount > 0; }).length,
    steps: stepped.length ? stepped.reduce(function (n, r) { return n + r.steps; }, 0) : null };
}

var OVERNIGHT_ACTIVE_STEPS = 500;

function missingRecoveryGuidance_(overnight, rows, dayClosed) {
  var base = dayClosed
    ? '이 날짜의 회복 기록은 하루가 끝날 때까지 수신되지 않았습니다. 전날 값을 이 날 상태로 사용하지 않습니다.'
    : '오늘 날짜의 회복 기록이 아직 없습니다. 어제 값을 오늘 상태로 사용하지 않습니다.';
  var silentDay = rows.length > (overnight ? overnight.windows : 0) &&
    rows.every(function (r) { return !(r.heartRateSampleCount > 0); });
  if (silentDay) {
    return base + ' 하루 15분 구간 ' + rows.length + '개 전체에 심박이 한 번도 들어오지 않았습니다. 시계 착용·Flow 동기화 여부를 확인하세요.';
  }
  if (overnight && overnight.heartRateWindows === 0) {
    return base + ' 00–06시 15분 구간 ' + overnight.windows + '개에 심박이 한 번도 들어오지 않았습니다. 밤사이 착용·동기화 여부를 확인하세요.';
  }
  // A stray sample or two (e.g. right at midnight) is not a recorded night either.
  if (overnight && overnight.heartRateWindows * 4 <= overnight.windows) {
    return base + ' 00–06시 15분 구간 ' + overnight.windows + '개 중 심박이 들어온 구간은 ' + overnight.heartRateWindows + '개뿐입니다. 밤사이 착용·동기화 여부를 확인하세요.';
  }
  // Heart rate arrived all night, but so did steps: the watch saw movement instead of a sleep period.
  if (overnight && overnight.steps !== null && overnight.steps >= OVERNIGHT_ACTIVE_STEPS) {
    return base + ' 00–06시에 심박과 함께 걸음 ' + overnight.steps + '보가 기록됐습니다. 시계가 이 시간을 수면으로 잡지 못했을 수 있습니다.';
  }
  return base;
}

function buildDailySummary_(date, windows, data) {
  var rows = windows.filter(function (r) { return dateKeyPure_(r.startMs) === date; });
  var overnight = summarizeOvernightHeartRate_(rows);
  // A finished day without Nightly Recharge is "unreceived", not "not yet".
  var dayClosed = (data.nowMs === undefined ? Date.now() : data.nowMs) >= localDayStartMs_(date) + 86400000;
  var steps = rows.filter(function (r) { return r.steps !== null; });
  var nights = (data.nightlyRecharges || []).filter(function (n) { return n.sleepResultDate === date; });
  nights.sort(function (a, b) { return String(b.modified || '').localeCompare(String(a.modified || '')); });
  var nightly = nights[0] || null;
  var indicator = nightly ? validNumber_(nightly.recoveryIndicator) : null;
  var labels = { 1: '매우 낮음', 2: '낮음', 3: '다소 낮음', 4: '보통', 5: '좋음', 6: '매우 좋음' };
  var sleep = (data.sleeps || []).filter(function (s) { return s.date === date; })[0] || null;
  return {
    date: date, windows: rows, nightly: nightly, sleep: sleep,
    workouts: (data.workouts || []).filter(function (workout) { return dateKeyPure_(workout.startMs) === date; }),
    // Sessions in the 7-day load window that ran 3h+ (likely never stopped); their load is counted as recorded.
    unstoppedWorkouts7: (data.workouts || []).filter(function (workout) {
      var day = dateKeyPure_(workout.startMs);
      return day > addIsoDays_(date, -7) && day <= date && workoutLooksUnstopped_(workout);
    }),
    workoutAccess: data.workoutAccess || 'unknown',
    sleepComparison: compareSleepHistory_(date, sleep, data.sleepHistory || data.sleeps || []),
    nightComparison: compareNightlyHistory_(date, nightly, data.nightlyHistory || data.nightlyRecharges || []),
    comparisonEligibleWindows: rows.filter(function (r) { return r.comparisonEligible; }).length,
    comparedWindows: rows.filter(function (r) { return r.baseline; }).length,
    hours: buildHourlyObservations_(rows),
    recoveryLabel: labels[indicator] || (dayClosed ? '미수신' : '아직 없음'), recoveryIndicator: labels[indicator] ? indicator : null,
    steps: steps.length ? steps.reduce(function (n, r) { return n + r.steps; }, 0) : null,
    observedWindows: rows.filter(function (r) { return r.heartRateSampleCount > 0; }).length,
    totalWindows: rows.length,
    heartRateSampleCount: rows.reduce(function (n, r) { return n + r.heartRateSampleCount; }, 0),
    stepMinutes: rows.reduce(function (n, r) { return n + r.stepMinutes; }, 0),
    activityMinutes: rows.reduce(function (n, r) { return n + r.metMinutes; }, 0),
    firstHeartRateAt: rows.reduce(function (n, r) { return r.firstHeartRateAt && (!n || r.firstHeartRateAt < n) ? r.firstHeartRateAt : n; }, null),
    lastHeartRateAt: rows.reduce(function (n, r) { return Math.max(n, r.lastHeartRateAt || 0); }, 0) || null,
    activeMinutes: rows.reduce(function (n, r) { return n + r.activeMinutes; }, 0),
    sleepAccess: data.sleepAccess,
    source: data.source,
    syncWarning: data.syncWarning || null,
    diagnostics: (data.diagnostics || []).filter(function (entry) { return entry.date === date; }),
    training: (data.training || []).filter(function (t) { return t.date === date; })[0] || null,
    temperature: (data.temperatureNights || []).filter(function (t) { return t.date === date; })[0] || null,
    resilience: (data.resilience || []).filter(function (r) { return r.date === date; })[0] || null,
    tests: (data.tests || []).filter(function (t) { return dateKeyPure_(t.startMs) === date; }),
    checkin: (data.checkins || []).filter(function (c) { return c.type === 'day_condition' && c.date === date; })[0] || null,
    wear: sumWear_(rows),
    overnightHeartRate: overnight,
    ppi: summarizePpi_(rows),
    missingExtendedScopes: data.missingExtendedScopes || [],
    guidance: nightly && validNumber_(nightly.ansRate) !== null && nightly.ansRate <= 2
      ? 'Polar 자율신경 회복이 낮은 단계입니다. 수면 길이·끊김·현재 피로를 함께 확인하세요. 낮의 심리적 스트레스 원인까지 알 수 있는 값은 아닙니다.'
      : indicator !== null && indicator <= 3
      ? '일정 사이 쉬는 시간을 먼저 확보하고, 운동 강도는 오늘 느끼는 피로와 함께 결정하세요.'
      : indicator !== null
        ? '회복 기록과 현재 몸 상태가 일치하는지 확인하고 오늘 일정을 조절하세요.'
        : missingRecoveryGuidance_(overnight, rows, dayClosed)
  };
}

function compareNightlyHistory_(date, nightly, history) {
  if (!nightly) return null;
  var byDate = {};
  history.forEach(function (n) {
    var distance = localDayStartMs_(date) - localDayStartMs_(n.sleepResultDate);
    if (distance > 0 && distance <= HEALINE.baselineDays * 86400000 &&
        positiveNumber_(n.meanNightlyRecoveryRmssd) && positiveNumber_(n.meanNightlyRecoveryRri)) byDate[n.sleepResultDate] = n;
  });
  var dates = Object.keys(byDate).sort();
  if (dates.length < 5 || localDayStartMs_(date) - localDayStartMs_(dates[dates.length - 1]) > 4 * 86400000) return null;
  var rmssd = median_(dates.map(function (d) { return byDate[d].meanNightlyRecoveryRmssd; }));
  var heart = median_(dates.map(function (d) { return 60000 / byDate[d].meanNightlyRecoveryRri; }));
  var currentRmssd = positiveNumber_(nightly.meanNightlyRecoveryRmssd), rri = positiveNumber_(nightly.meanNightlyRecoveryRri);
  return { reference: 'previous_received_nights_within_14_days', dates: dates, nights: dates.length,
    medianRmssdMs: round_(rmssd, 1), medianHeartRateFromRriBpm: round_(heart, 1),
    rmssdChangePercent: currentRmssd ? round_((currentRmssd / rmssd - 1) * 100, 1) : null,
    heartRateChangeBpm: rri ? round_(60000 / rri - heart, 1) : null };
}

// Sleep start is compared as minutes after local noon so 23:30 and 00:30 stay 60 minutes apart.
function sleepStartMinutesFromNoon_(startMs) {
  var minutes = Math.floor(((startMs + 9 * 3600000) % 86400000) / 60000);
  return (minutes - 720 + 1440) % 1440;
}

function compareSleepHistory_(date, sleep, history) {
  if (!sleep) return null;
  var byDate = {};
  history.forEach(function (s) {
    var distance = localDayStartMs_(date) - localDayStartMs_(s.date);
    if (distance > 0 && distance <= HEALINE.baselineDays * 86400000 && positiveNumber_(s.durationMinutes) &&
        validNumber_(s.startMs) !== null) byDate[s.date] = s;
  });
  var dates = Object.keys(byDate).sort();
  if (dates.length < 3) return { nights: dates.length, medianStartFromNoonMinutes: null, medianDurationMinutes: null,
    startShiftMinutes: null, durationChangeMinutes: null };
  var start = Math.round(median_(dates.map(function (d) { return sleepStartMinutesFromNoon_(byDate[d].startMs); })));
  var duration = Math.round(median_(dates.map(function (d) { return byDate[d].durationMinutes; })));
  return { reference: 'previous_received_nights_within_14_days', nights: dates.length,
    medianStartFromNoonMinutes: start, medianDurationMinutes: duration,
    startShiftMinutes: sleepStartMinutesFromNoon_(sleep.startMs) - start,
    durationChangeMinutes: sleep.durationMinutes - duration };
}

function seoulHourPure_(timestampMs) { return new Date(timestampMs + 9 * 3600000).getUTCHours(); }
function percentile_(values, fraction) {
  if (!values.length) return null;
  var sorted = values.slice().sort(function (a, b) { return a - b; });
  var index = (sorted.length - 1) * fraction, low = Math.floor(index), high = Math.ceil(index);
  return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}
function median_(values) { return percentile_(values, 0.5); }
function mean_(values) { return values.reduce(function (sum, v) { return sum + v; }, 0) / values.length; }
function round_(value, digits) { var scale = Math.pow(10, digits); return Math.round(value * scale) / scale; }
