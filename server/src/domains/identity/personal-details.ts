import { accountToday } from "../../shared/account-calendar.js";
import { validDay } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { recordsChanged } from "../../shared/record-events.js";

export const sexes = ["male", "female"] as const;
export type Sex = (typeof sexes)[number];
export type PersonalDetails = { birthDate: string | null; sex: Sex | null };

export async function personalDetails(user: string): Promise<PersonalDetails> {
  const {
    rows: [row],
  } = await postgresConnection().query<PersonalDetails>(
    `SELECT to_char(birth_date,'YYYY-MM-DD') AS "birthDate",sex
     FROM identity.personal_details WHERE user_id=$1`,
    [user],
  );
  return row ?? { birthDate: null, sex: null };
}

export async function savePersonalDetails(
  user: string,
  input: PersonalDetails,
) {
  const birthDate = input.birthDate === null ? null : validDay(input.birthDate);
  if (birthDate) {
    const today = await accountToday(user);
    const age = Number(today.slice(0, 4)) - Number(birthDate.slice(0, 4));
    if (birthDate > today || age > 130)
      throw new HttpError(400, "Enter a valid date of birth.");
  }
  await postgresConnection().query(
    `INSERT INTO identity.personal_details (user_id,birth_date,sex) VALUES ($1,$2,$3)
     ON CONFLICT (user_id) DO UPDATE SET birth_date=excluded.birth_date,sex=excluded.sex`,
    [user, birthDate, input.sex],
  );
  recordsChanged(user);
  return personalDetails(user);
}
