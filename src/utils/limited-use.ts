/** The sheet's record of a limited feature. Its total can depend on an ability, proficiency or class level. */
export interface LimitedUse {
  maxUses?: number | null;
  numberUsed?: number | null;
  resetType?: number | null;
  statModifierUsesId?: number | null;
  /** 2 multiplies by the ability modifier; anything else adds it. */
  operator?: number | null;
  useProficiencyBonus?: boolean;
  proficiencyBonusOperator?: number | null;
}

/** Uses by class level, for features that gain more as the class levels up. */
export type UsesByLevel = Array<{ level: number | null; uses: number }> | null | undefined;

/** How many uses a feature has in total. 0 means the sheet doesn't say, or there is no limit. */
export function limitedUseTotal(
  use: LimitedUse,
  abilityMod: (abilityId: number) => number,
  proficiencyBonus: number,
  usesByLevel?: UsesByLevel,
  classLevel = 0,
): number {
  if (use.maxUses === -1) return 0;
  let total = use.maxUses ?? 0;
  if (use.statModifierUsesId) {
    const mod = abilityMod(use.statModifierUsesId);
    // Such features always allow at least one use, even with a low ability.
    total = Math.max(1, use.operator === 2 ? total * mod : total + mod);
  }
  if (use.useProficiencyBonus) {
    total = use.proficiencyBonusOperator === 2 ? total * proficiencyBonus : total + proficiencyBonus;
  }
  if (total > 0) return total;
  const reached = (usesByLevel ?? []).filter((l) => (l.level ?? 1) <= classLevel);
  return reached.sort((a, b) => (b.level ?? 1) - (a.level ?? 1))[0]?.uses ?? 0;
}
