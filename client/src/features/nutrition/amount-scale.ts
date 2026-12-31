import { baseAmount, usualAmounts, type Amount } from "./log-amount.ts";
import type { Food } from "./types.ts";

/** The amount logged most often, then the food's own profile. */
export function firstAmount(
  food: Pick<
    Food,
    "unit" | "amountPerPiece" | "portions" | "typical" | "macros" | "suggested"
  >,
): Amount | undefined {
  const portion = food.portions?.[0];
  const logged: Amount | undefined =
    portion &&
    ("pieces" in portion
      ? { unit: "piece", value: portion.pieces }
      : { unit: "base", value: portion.quantity });
  if (logged && baseAmount(food, logged) !== null) return logged;
  if (food.suggested) return { unit: "base", value: food.suggested };
  return usualAmounts(food)[0];
}

/** A scale to slide along. Marks are the amounts logged most often. */
export interface Scale {
  step: number;
  /** Pixels between two ticks. */
  gap: number;
  /** Ticks between two labels. */
  major: number;
  max: number;
  marks: number[];
}
type Measured = Pick<
  Food,
  "unit" | "amountPerPiece" | "portions" | "typical" | "macros"
>;
const tidy = (value: number) => Math.round(value * 1000) / 1000;
/** Halves for a banana, whole pieces for a date. */
const pieceStep = (size: number) => (size >= 30 ? 0.5 : 1);

/** Fine steps for butter, coarse ones for juice, up to twice the usual amount. */
export function amountScale(food: Measured, unit: Amount["unit"]): Scale {
  const size = food.amountPerPiece ?? 1;
  const usual = Math.max(
    0,
    ...usualAmounts(food).map((amount) => baseAmount(food, amount) ?? 0),
  );
  const marks = (food.portions ?? []).flatMap((portion) =>
    "pieces" in portion
      ? unit === "piece"
        ? [portion.pieces]
        : []
      : unit === "base"
        ? [portion.quantity]
        : [],
  );
  let step: number, gap: number, major: number, top: number;
  if (unit === "piece") {
    step = pieceStep(size);
    [gap, major] = step < 1 ? [24, 2] : [10, 5];
    top = usual / size;
  } else {
    top = usual || 100;
    step =
      top <= 60
        ? 1
        : top <= 400
          ? 5
          : top > 2000 || (food.unit === "ml" && top >= 500)
            ? 50
            : 10;
    [gap, major] = [10, step === 50 ? 5 : 10];
  }
  const label = step * major;
  return {
    step,
    gap,
    major,
    max: Math.max(2, Math.ceil((top * 2) / label)) * label,
    marks,
  };
}
/** On a wide card the ticks move apart until the scale fills it. Phones keep the finger-sized gap. */
export function fitScale(scale: Scale, width: number): Scale {
  if (width < 560) return scale;
  const fill = Math.floor((width * scale.step) / scale.max);
  // Labels further apart than this no longer read as one scale.
  const gap = Math.max(
    scale.gap,
    Math.min(fill, Math.floor(240 / scale.major)),
  );
  return gap === scale.gap ? scale : { ...scale, gap };
}
export const scaleOffset = (scale: Scale, value: number) =>
  (Math.min(Math.max(value, 0), scale.max) / scale.step) * scale.gap;
/** The amount at a position. A mark wins over the tick beside it. */
export function scaleValue(scale: Scale, offset: number) {
  const raw = (offset / scale.gap) * scale.step;
  const near = scale.marks
    .filter((mark) => Math.abs(mark - raw) <= scale.step / 2)
    .sort((a, b) => Math.abs(a - raw) - Math.abs(b - raw))[0];
  return (
    near ??
    tidy(
      Math.min(
        scale.max,
        Math.max(scale.step, Math.round(raw / scale.step) * scale.step),
      ),
    )
  );
}
/** The same amount in the other unit. Pieces are rounded to what is shown. */
export function otherUnit(
  food: Pick<Food, "amountPerPiece">,
  amount: Amount,
): Amount | undefined {
  const size = food.amountPerPiece;
  if (!size) return undefined;
  if (amount.unit === "piece")
    return { unit: "base", value: tidy(amount.value * size) };
  const step = pieceStep(size);
  return {
    unit: "piece",
    value: Math.max(step, Math.round(amount.value / size / step) * step),
  };
}
