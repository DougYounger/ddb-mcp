// Dice rules, kept apart from the page so they can be tested.

export const DICE = [4, 6, 8, 10, 12, 20, 100];

/** A fair whole number from 1 to `sides`. */
export function rollDie(sides) {
  // Skip the few values at the top of the range that would favor low numbers.
  const limit = Math.floor(2 ** 32 / sides) * sides;
  const buffer = new Uint32Array(1);
  do crypto.getRandomValues(buffer);
  while (buffer[0] >= limit);
  return (buffer[0] % sides) + 1;
}

/** Text such as "2d6 + 1d20 − 1" for a pool like { 6: 2, 20: 1 }. */
export function formula(pool, modifier = 0) {
  const dice = DICE.filter((sides) => pool[sides] > 0).map((sides) => `${pool[sides]}d${sides}`).join(" + ");
  if (!modifier) return dice;
  return `${dice} ${modifier > 0 ? "+" : "−"} ${Math.abs(modifier)}`;
}

/**
 * Rolls a pool of dice and adds the modifier. With "advantage" or
 * "disadvantage", a lone d20 is rolled twice and the worse or better one is
 * marked `dropped`. `natural` is 20 or 1 when a lone d20 lands on it.
 */
export function rollPool(pool, { modifier = 0, mode = "normal", roll = rollDie } = {}) {
  const dice = [];
  let natural = null;
  for (const sides of DICE) {
    const count = pool[sides] ?? 0;
    const rolled = Array.from({ length: count }, () => ({ sides, value: roll(sides), dropped: false }));
    if (sides === 20 && count === 1) {
      if (mode !== "normal") {
        rolled.push({ sides, value: roll(sides), dropped: false });
        const [a, b] = rolled;
        const firstWins = mode === "advantage" ? a.value >= b.value : a.value <= b.value;
        (firstWins ? b : a).dropped = true;
      }
      const kept = rolled.find((d) => !d.dropped).value;
      if (kept === 20 || kept === 1) natural = kept;
    }
    dice.push(...rolled);
  }
  const total = dice.reduce((sum, d) => (d.dropped ? sum : sum + d.value), modifier);
  return { dice, modifier, total, natural };
}

/**
 * Rolls one option of a spell: a result for each of its parts, such as one per
 * damage type. A critical hit doubles the dice but not the bonus. An option
 * marked `maximize` takes the highest number on every die instead of rolling.
 */
export function rollOption({ parts, maximize = false }, { critical = false, roll = rollDie } = {}) {
  return parts.map(({ count, sides, bonus, type }) => ({
    type,
    ...rollPool({ [sides]: count * (critical ? 2 : 1) }, { modifier: bonus, roll: maximize ? (max) => max : roll }),
  }));
}

/** Text for an option's dice, such as "2d8 cold + 1d6 fire", or its fixed total when maximized. */
export function optionText({ parts, maximize = false }) {
  return parts
    .map(({ count, sides, bonus, type }) => [maximize ? String(count * sides + bonus) : count > 0 ? formula({ [sides]: count }, bonus) : String(bonus), type.toLowerCase()].filter(Boolean).join(" "))
    .join(" + ");
}

/**
 * Advantage and disadvantage from conditions and spell effects on a character.
 * `active` lists { def, level } with the catalog entry; `on` is "check", "save" or "attack".
 */
export function effectNotes(active, on, ability) {
  return active.flatMap(({ def, level }) =>
    (def.rolls ?? [])
      .filter((r) => r.on === on && (!r.ability || r.ability === ability) && (level ?? 1) >= (r.minLevel ?? 1))
      .map((r) => ({ mode: r.mode, source: def.name, when: r.when ?? null })),
  );
}

/**
 * How to roll given everything that applies, plus the mode picked by hand.
 * Notes with a `when` are left to the player. Any advantage and any
 * disadvantage cancel out, however many there are of each.
 */
export function rollMode(notes, picked = "normal") {
  const modes = new Set([picked, ...notes.filter((n) => !n.when).map((n) => n.mode)]);
  const advantage = modes.has("advantage");
  const disadvantage = modes.has("disadvantage");
  if (advantage === disadvantage) return { mode: "normal", canceled: advantage };
  return { mode: advantage ? "advantage" : "disadvantage", canceled: false };
}
