import { formatNumber } from "../../shared/format.ts";
export interface BodyRow {
  id: string;
  day: string;
  measuredAt?: string;
  time?: string;
  recordedAt?: string;
  values: { field: string; value: number }[];
  notes: string;
  revision: string;
}

export const bodyGroups = [
  { label: "General", names: ["Height"] },
  {
    label: "Upper body",
    names: [
      "Bideltoid width",
      "Shoulder circumference",
      "Chest circumference",
      "Upper arm circumference",
      "Forearm circumference",
      "Neck circumference",
    ],
  },
  { label: "Torso", names: ["Waist circumference", "Hip circumference"] },
  { label: "Lower body", names: ["Thigh circumference", "Calf circumference"] },
];
export const cm = (name: string) => name + " (cm)";
const aliases: Record<string, string> = {
  "Waist (cm)": cm("Waist circumference"),
  "Hips (cm)": cm("Hip circumference"),
  "Chest (cm)": cm("Chest circumference"),
};
export const canonicalField = (field: string) => aliases[field] ?? field;
export function defaultMetric(fields: string[], rows: BodyRow[]) {
  const withData = fields.filter((field) =>
    rows.some((row) => reading(row, field) !== undefined),
  );
  const preferred = withData.filter(
    (field) => canonicalField(field) !== cm("Height"),
  );
  return (
    preferred.find(
      (field) =>
        rows.filter((row) => reading(row, field) !== undefined).length > 1,
    ) ??
    preferred[0] ??
    withData[0] ??
    fields[0] ??
    ""
  );
}
export function latestMeasurements(fields: string[], rows: BodyRow[]) {
  return fields.map((field) => {
    const readings = rows.flatMap((row) => {
      const value = reading(row, field);
      return value === undefined ? [] : [{ value, day: row.day }];
    });
    return {
      field,
      latest: readings[0],
      previous: readings[1],
      delta: readings.length > 1 ? readings[0].value - readings[1].value : null,
    };
  });
}
export const guidance: Record<string, string> = {
  Height:
    "Measure barefoot, standing upright against a wall with your head level.",
  "Bideltoid width":
    "Measure the straight horizontal distance between the outermost points of the deltoids with your shoulders relaxed. Use a straight measuring tool, not a tape following the body.",
  "Shoulder circumference":
    "Measure around your shoulders with the tape passing over the widest part of both deltoids. Keep your arms relaxed.",
  "Chest circumference":
    "Place the tape horizontally around the chest at a consistent landmark. Keep your arms relaxed and read after a normal exhalation.",
  "Waist circumference":
    "Measure around your waist at navel level after a normal exhalation, without pulling your stomach in.",
  "Hip circumference":
    "Measure horizontally around the widest part of your buttocks with your feet together.",
  "Upper arm circumference":
    "Measure flexed at the largest part of the upper arm, using the same arm and technique each time.",
  "Forearm circumference":
    "Measure around the widest part of the forearm, using the same arm and posture each time.",
  "Neck circumference":
    "Measure just below the larynx with your head level and the tape resting lightly against the skin.",
  "Thigh circumference":
    "Use a consistent marked location on the same thigh. Stand with your weight evenly distributed and keep your muscles relaxed.",
  "Calf circumference":
    "Measure around the widest part of the same calf while standing with your weight evenly distributed.",
};
export const ratios = [
  {
    label: "Shoulder-to-waist",
    a: cm("Shoulder circumference"),
    b: cm("Waist circumference"),
  },
  {
    label: "Chest-to-waist",
    a: cm("Chest circumference"),
    b: cm("Waist circumference"),
  },
  { label: "Bideltoid-to-height", a: cm("Bideltoid width"), b: cm("Height") },
];
export const reading = (row: BodyRow, field: string) =>
  row.values.find((value) => value.field === field)?.value;
const anatomicalReading = (row: BodyRow, field: string) =>
  reading(row, field) ??
  row.values.find(
    (value) => canonicalField(value.field) === canonicalField(field),
  )?.value;
export const formatValue = (value: number, digits = 2) =>
  formatNumber(value, digits);

export function ratioReading(row: BodyRow, ratio: (typeof ratios)[number]) {
  const a = anatomicalReading(row, ratio.a),
    b = anatomicalReading(row, ratio.b);
  return a !== undefined && b !== undefined && a > 0 && b > 0
    ? { value: a / b, detail: `${formatValue(a)} cm ÷ ${formatValue(b)} cm` }
    : undefined;
}

export const vitalFields = [
  "Systolic blood pressure (mmHg)",
  "Diastolic blood pressure (mmHg)",
  "Heart rate (bpm)",
] as const;

export interface MeasurementGroup {
  label: string;
  fields: string[];
}
export interface MeasurementStep {
  id: string;
  title: string;
  fields: string[];
  instruction?: string;
  illustration?: string;
  required: string[];
}
export interface MeasurementProfile {
  id: string;
  label: string;
  groups: MeasurementGroup[];
  preparation: string;
  steps: MeasurementStep[];
}
export const fieldLabel = (name: string) => name.replace(/ \([^)]+\)$/, "");
export const fieldUnit = (name: string) =>
  name.match(/\(([^)]+)\)$/)?.[1] ?? "";

export function measurementProfiles(fields: string[]): MeasurementProfile[] {
  const known = bodyGroups.flatMap((group) => group.names.map(cm));
  const groups = [
    ...bodyGroups.map((group) => ({
      label: group.label,
      fields: group.names.flatMap((name) =>
        fields.filter((field) => canonicalField(field) === cm(name)),
      ),
    })),
    {
      label: "Other",
      fields: fields.filter(
        (name) =>
          !known.includes(canonicalField(name)) &&
          !(vitalFields as readonly string[]).includes(name) &&
          !name.startsWith("RENPHO "),
      ),
    },
  ].filter((group) => group.fields.length);
  const scalar = (field: string): MeasurementStep => ({
    id: field,
    title: field,
    fields: [field],
    required: [field],
    instruction: guidance[fieldLabel(canonicalField(field))],
    illustration: guidance[fieldLabel(canonicalField(field))]
      ? fieldLabel(canonicalField(field))
      : undefined,
  });
  const result: MeasurementProfile[] = [
    {
      id: "body",
      label: "Body measurements",
      groups,
      preparation:
        "Use a flexible measuring tape and a straight measuring tool. Keep the same side, posture, landmarks and time of day between sessions.",
      steps: groups.flatMap((group) => group.fields.map(scalar)),
    },
  ];
  const pressure = vitalFields
    .slice(0, 2)
    .filter((name) => fields.includes(name));
  const heart = fields.includes(vitalFields[2]) ? [vitalFields[2]] : [];
  if (pressure.length === 2 || heart.length) {
    const steps: MeasurementStep[] = [];
    if (pressure.length === 2)
      steps.push({
        id: "blood-pressure",
        title: "Blood pressure",
        fields: [...pressure, ...heart],
        required: pressure,
        instruction:
          "Sit quietly for five minutes. Support your back and arm, keep both feet flat on the floor, and position the upper-arm cuff at heart level. Do not speak while measuring.",
        illustration: "blood-pressure",
      });
    if (heart.length)
      steps.push({
        id: "heart-rate",
        title: "Heart rate",
        fields: heart,
        required: heart,
        instruction:
          "Measure while resting. Record the displayed pulse in beats per minute.",
      });
    result.push({
      id: "vitals",
      label: "Vitals",
      groups: [{ label: "Vitals", fields: [...pressure, ...heart] }],
      preparation:
        "Prepare your measurement device and rest quietly before recording a reading.",
      steps,
    });
  }
  const scaleFields = fields.filter((name) => name.startsWith("RENPHO "));
  if (scaleFields.length)
    result.push({
      id: "renpho",
      label: "Body composition",
      groups: [{ label: "RENPHO estimates", fields: scaleFields }],
      preparation: "Automatically imported scale estimates.",
      steps: [],
    });
  return result;
}

export function profileSteps(
  profile: MeasurementProfile,
  selected: string[],
): MeasurementStep[] {
  const remaining = new Set(selected);
  return profile.steps.flatMap((step) => {
    const fields = step.fields.filter((name) => remaining.has(name));
    if (!fields.length || !step.required.every((name) => fields.includes(name)))
      return [];
    for (const field of fields) remaining.delete(field);
    return [{ ...step, fields }];
  });
}

export function validMeasurement(field: string, value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    value > 1_000_000
  )
    return false;
  return (
    !(vitalFields as readonly string[]).includes(field) ||
    (value > 0 && Number.isInteger(value))
  );
}

export function pressureError(
  values: Record<string, number | string | undefined>,
) {
  const [systolic, diastolic] = vitalFields.map((field) => values[field]);
  const present = (value: unknown) => value !== undefined && value !== "";
  if (present(systolic) !== present(diastolic))
    return "Record systolic and diastolic pressure together.";
  if (
    typeof systolic === "number" &&
    typeof diastolic === "number" &&
    systolic <= diastolic
  )
    return "Systolic pressure must be greater than diastolic pressure. Check the reading.";
  return "";
}

export function pressureReadings(rows: BodyRow[]) {
  return rows
    .flatMap((row) => {
      const systolic = reading(row, vitalFields[0]),
        diastolic = reading(row, vitalFields[1]);
      return systolic === undefined || diastolic === undefined
        ? []
        : [
            {
              id: row.id,
              day: row.day,
              date: row.measuredAt ?? row.day,
              recordedAt: row.recordedAt ?? "",
              systolic,
              diastolic,
              pulse: reading(row, vitalFields[2]),
              notes: row.notes,
            },
          ];
    })
    .sort(
      (a, b) =>
        a.date.localeCompare(b.date) ||
        a.recordedAt.localeCompare(b.recordedAt),
    );
}

export function pressureAverage(
  readings: ReturnType<typeof pressureReadings>,
  from: string,
) {
  const selected = readings.filter((item) => item.day >= from);
  if (!selected.length) return undefined;
  return {
    systolic:
      selected.reduce((sum, item) => sum + item.systolic, 0) / selected.length,
    diastolic:
      selected.reduce((sum, item) => sum + item.diastolic, 0) / selected.length,
    count: selected.length,
  };
}
