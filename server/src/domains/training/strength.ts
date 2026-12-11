// Epley, with single repetitions represented by the recorded load itself.
export const epley = (load: number, reps: number) =>
  reps === 1 ? load : load * (1 + reps / 30);
