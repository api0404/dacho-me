import assert from "node:assert/strict";
import test from "node:test";

const build = process.env.DACHO_TEST_BUILD_DIR || "../dist";
const { estimateNight, sleepAverages, sleepClock } = await import(build + "/src/domains/activity/sleep-model.js");
const clock = sleepClock("Europe/Vienna");
const day = "2026-02-10", before = "2026-02-09";

/** "23:40 closed" lines; times from 18:00 belong to the previous evening. */
function night(lines, now = "14:00") {
  const at = time => clock.at(time >= "18:00" ? before : day, time);
  const signals = lines.map(line => { const [time, kind] = line.split(" "); return { at: at(time), kind }; });
  const result = estimateNight(signals, day, clock, at(now));
  return result && [result.bedtime && clock.timeAt(result.bedtime), result.wake && clock.timeAt(result.wake)];
}

test("the last closed and first opened signal frame the night", () => {
  assert.deepEqual(night(["21:10 opened", "21:40 closed", "23:20 opened", "23:41 closed", "07:15 opened", "07:20 closed"]), ["23:41", "07:15"]);
  // Signals may arrive in any order and more than once.
  assert.deepEqual(night(["07:15 opened", "23:41 closed", "07:15 opened", "23:20 opened"]), ["23:41", "07:15"]);
});

test("an alarm ends the night even when the phone stays unused for the rest of the morning", () => {
  assert.deepEqual(night(["00:50 closed", "06:00 alarm", "12:30 opened"]), ["00:50", "06:00"]);
  assert.deepEqual(night(["23:30 closed", "04:30 alarm", "08:00 opened"]), ["23:30", "04:30"]);
});

test("a brief look at the phone during the night does not split it", () => {
  assert.deepEqual(night(["23:30 closed", "02:00 opened", "02:05 closed", "07:00 opened"]), ["23:30", "07:00"]);
  assert.deepEqual(night(["23:10 closed", "03:30 opened", "03:40 closed", "06:45 alarm"]), ["23:10", "06:45"]);
  // An hour of use is a real interruption, so only the longer part counts.
  assert.deepEqual(night(["22:50 closed", "01:30 opened", "02:30 closed", "08:00 opened"]), ["02:30", "08:00"]);
});

test("a quiet evening is not mistaken for sleep", () => {
  assert.deepEqual(night(["18:30 closed", "22:30 opened", "23:00 closed", "07:00 opened"]), ["23:00", "07:00"]);
  assert.deepEqual(night(["18:00 closed", "01:00 opened", "01:15 closed", "07:30 opened"]), ["01:15", "07:30"]);
});

test("an app left open overnight still marks when it was last opened", () => {
  assert.deepEqual(night(["23:15 opened", "07:05 closed"]), ["23:15", "07:05"]);
  // Watching something for two hours is use, not sleep.
  assert.deepEqual(night(["23:00 opened", "01:20 closed", "08:00 opened"]), ["01:20", "08:00"]);
});

test("a missing side stays unknown", () => {
  assert.deepEqual(night(["23:40 closed"], "07:30"), ["23:40", null]);
  assert.deepEqual(night(["07:10 opened", "07:30 closed"]), [null, "07:10"]);
  assert.equal(night([]), null);
  assert.equal(night(["23:40 closed"], "00:30"), null);
});

test("nights without a plausible quiet stretch have no estimate", () => {
  const hourly = Array.from({ length: 20 }, (_, hour) => String((hour + 18) % 24).padStart(2, "0") + ":00 opened");
  assert.equal(night(hourly), null);
});

test("signals belong to the date of the wake-up and afternoons to no night", () => {
  assert.equal(clock.nightAt(clock.at(before, "18:00")), day);
  assert.equal(clock.nightAt(clock.at(day, "00:10")), day);
  assert.equal(clock.nightAt(clock.at(day, "13:59")), day);
  assert.equal(clock.nightAt(clock.at(day, "14:00")), undefined);
});

test("wall times stay correct across both clock changes", () => {
  for (const date of ["2026-03-29", "2026-10-25"]) for (const time of ["00:30", "05:00", "07:15", "18:00"]) {
    const stamp = clock.at(date, time);
    assert.equal(clock.dayAt(stamp) + " " + clock.timeAt(stamp), date + " " + time);
  }
  const length = date => (clock.at(date, "07:00") - clock.at(date === "2026-03-29" ? "2026-03-28" : "2026-10-24", "23:00")) / 3600000;
  assert.equal(length("2026-03-29"), 7);
  assert.equal(length("2026-10-25"), 9);
});

test("usual times are averaged across midnight and missing ratings stay out", () => {
  const night = (bedtime, wake, minutes, quality = null) => ({ bedtime, wake, minutes, quality });
  assert.deepEqual(sleepAverages([night("23:30", "07:00", 450, 4), night("00:30", "08:00", 450)]),
    { confirmedNights: 2, minutes: 450, bedtime: "00:00", wake: "07:30", quality: 4 });
  assert.deepEqual(sleepAverages([night("05:00", "11:00", 360), night("06:00", "13:00", 420)]),
    { confirmedNights: 2, minutes: 390, bedtime: "05:30", wake: "12:00", quality: null });
  assert.deepEqual(sleepAverages([]), { confirmedNights: 0, minutes: null, bedtime: null, wake: null, quality: null });
});
