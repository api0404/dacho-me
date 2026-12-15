import assert from "node:assert/strict";
import test from "node:test";
const { dateValue } = await import((process.env.DACHO_TEST_BUILD_DIR || "../dist") + "/src/domains/weight/date.js");

test("Vienna clock conversion handles time zones, missing times and repeated times", () => {
  assert.equal(dateValue("2026-11-23", ""), "2026-11-23");
  assert.equal(dateValue("2026-11-23", "07:30"), "2026-11-23T06:30:00.000Z");
  assert.equal(dateValue("2026-07-01", "07:30"), "2026-07-01T05:30:00.000Z");
  assert.throws(() => dateValue("2026-03-29", "02:30"), /clock change/);
  assert.throws(() => dateValue("2026-10-25", "02:30"), /clock change/);
});

const { vitalFields, validateVitalValues } = await import((process.env.DACHO_TEST_BUILD_DIR || "../dist") + "/src/domains/weight/measurement-fields.js");
test("vitals require a complete ordered pressure pair, but do not discard high readings", () => {
  const reading = (systolic, diastolic) => [{ field: vitalFields[0].name, value: systolic }, { field: vitalFields[1].name, value: diastolic }];
  assert.doesNotThrow(() => validateVitalValues(reading(142, 67)));
  assert.doesNotThrow(() => validateVitalValues(reading(250, 140)));
  assert.doesNotThrow(() => validateVitalValues([{ field: vitalFields[2].name, value: 65 }]));
  assert.throws(() => validateVitalValues([{ field: vitalFields[0].name, value: 142 }]), /together/);
  assert.throws(() => validateVitalValues(reading(67, 142)), /greater/);
  assert.throws(() => validateVitalValues(reading(142.5, 67)), /whole number/);
});
