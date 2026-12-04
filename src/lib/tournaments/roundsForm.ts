import { effectiveRounds, isBracketSize, MAX_POOLS, MAX_ROUNDS, validateRounds, type RoundsSetting } from "@/domain";

// Field names of the rounds in the configuration form: roundsCount ("auto" or 1..4), then for round i (1..4):
// round{i}Type ("auto" | "pools" | "knockout"), round{i}Pools, round{i}Qualifiers (a number or empty = "I don't know"),
// round{i}Brackets ("auto" | "1" | "2"), round{i}Size ("auto" | 2 | 4 | 8 | 16 | 32: the number of teams a bracket starts with).
const text = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : null;
};
const optionalInt = (value: string | null, min: number, max: number): number | null | "invalid" => {
  if (value === null || value === "" || value === "auto") return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : "invalid";
};

export type RoundsFormResult = { ok: true; rounds: RoundsSetting } | { ok: false } | { ok: "absent" };

// Reads the rounds of the form. "absent" = the form does not carry them (an older page): the current ones are kept.
export function parseRoundsForm(formData: FormData, poolCount: number): RoundsFormResult {
  const rawCount = text(formData, "roundsCount");
  if (rawCount === null) return { ok: "absent" };
  const count = optionalInt(rawCount, 1, MAX_ROUNDS);
  if (count === "invalid") return { ok: false };
  if (count === null) return { ok: true, rounds: { count: null, list: [] } }; // "I don't know": the AI decides everything
  const list = [];
  for (let i = 1; i <= count; i++) {
    const rawType = text(formData, `round${i}Type`);
    const type: "pools" | "knockout" | null = rawType === "pools" || rawType === "knockout" ? rawType : null;
    const pools = optionalInt(text(formData, `round${i}Pools`), 1, MAX_POOLS);
    const qualifiers = optionalInt(text(formData, `round${i}Qualifiers`), 1, 16);
    const rawBrackets = optionalInt(text(formData, `round${i}Brackets`), 1, 2);
    const size = optionalInt(text(formData, `round${i}Size`), 2, 64);
    if (pools === "invalid" || qualifiers === "invalid" || rawBrackets === "invalid" || size === "invalid" || (size !== null && !isBracketSize(size))) return { ok: false };
    list.push({ type: i === 1 ? ("pools" as const) : type, pools, qualifiers, brackets: rawBrackets === null ? null : (rawBrackets as 1 | 2), size });
  }
  const rounds: RoundsSetting = { count, list };
  // a bracket can only be the last round, round 1 is pools
  if (validateRounds(effectiveRounds(rounds, poolCount)).length > 0) return { ok: false };
  return { ok: true, rounds };
}
