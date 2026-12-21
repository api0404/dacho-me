import { z } from "zod";

const set = z.object({
  exercise: z.string(),
  exercise_id: z.string(),
  source_name: z.string(),
  set_id: z.string(),
  number: z.number().int().positive(),
  weight: z.number().nullable(),
  reps: z.number().int().nullable(),
  rir: z.number().nullable(),
  note: z.string(),
  seconds: z.number().nullable(),
  exercise_order: z.number().int().nullable(),
});
export const workoutSchema = z.object({
  key: z.string().min(1),
  source_id: z.string(),
  completed: z.iso.datetime({ offset: true }),
  day: z.string().nullable(),
  title: z.string(),
  program: z.string(),
  sets: z.array(set),
  fully_mapped: z.boolean(),
  duration_seconds: z.number().int().positive().nullable(),
  program_context: z
    .object({
      programId: z.string().min(1).max(240).nullable(),
      enrollmentId: z.string().min(1).max(240).nullable(),
      week: z.number().int().min(0).max(500).nullable(),
      day: z.number().int().min(0).max(500).nullable(),
    })
    .nullish(),
});
export type Workout = z.infer<typeof workoutSchema>;
