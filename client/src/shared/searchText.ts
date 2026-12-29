/** Lower-case words without accents or punctuation, so "Übungen" and "ubungen" match. */
export const normalizeSearch = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();
