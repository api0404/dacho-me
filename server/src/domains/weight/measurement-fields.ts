import { HttpError } from "../../shared/errors.js";
export const vitalFields = [
  { name: "Systolic blood pressure (mmHg)", unit: "mmHg" },
  { name: "Diastolic blood pressure (mmHg)", unit: "mmHg" },
  { name: "Heart rate (bpm)", unit: "bpm" },
] as const;

export function validateVitalValues(
  values: { field: string; value: number }[],
) {
  const measurements = new Map(
    values.map(({ field, value }) => [field, value]),
  );
  for (const { name } of vitalFields) {
    const value = measurements.get(name);
    if (value !== undefined && (!Number.isInteger(value) || value <= 0))
      throw new HttpError(422, name + " must be a positive whole number.");
  }
  const systolic = measurements.get(vitalFields[0].name);
  const diastolic = measurements.get(vitalFields[1].name);
  if ((systolic === undefined) !== (diastolic === undefined))
    throw new HttpError(
      422,
      "Record systolic and diastolic pressure together.",
    );
  if (
    systolic !== undefined &&
    diastolic !== undefined &&
    systolic <= diastolic
  )
    throw new HttpError(
      422,
      "Systolic pressure must be greater than diastolic pressure. Check the reading.",
    );
}
