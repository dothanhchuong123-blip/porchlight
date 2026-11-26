const SPECIAL_LATIN_FOLD: Record<string, string> = {
  đ: "d",
  Đ: "D",
  ð: "d",
  Ð: "D",
  ß: "ss",
  ø: "o",
  Ø: "O",
  æ: "ae",
  Æ: "AE",
  œ: "oe",
  Œ: "OE",
  ł: "l",
  Ł: "L",
  þ: "th",
  Þ: "TH",
  ı: "i",
};

const SPECIAL_LATIN_RE = /[đĐðÐßøØæÆœŒłŁþÞı]/g;
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;

/**
 * Folds Latin diacritics and special letters (e.g. `đ→d`, `ß→ss`, `ø→o`, `æ→ae`)
 * while leaving non-Latin scripts (Japanese, Arabic, Cyrillic, etc.) untouched.
 */
export function foldLatinAccents(input: string): string {
  return input
    .replace(SPECIAL_LATIN_RE, (ch) => SPECIAL_LATIN_FOLD[ch] ?? ch)
    .normalize("NFD")
    .replace(COMBINING_MARKS_RE, "");
}
