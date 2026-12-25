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
