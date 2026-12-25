import { DICE, effectNotes, formula, optionText, rollMode, rollOption, rollPool } from "/dice.js";
import { DND_AMPERSAND, ICONS } from "/icons.js";

/** True on tablets and phones, where nothing hovers and press-and-hold is the right-click. */
const TOUCH = window.matchMedia("(hover: none)").matches;
const AUTO_REFRESH_MS = 60_000;

const els = {
  title: document.getElementById("campaign-title"),
  select: document.getElementById("campaign-select"),
  hiddenSelect: document.getElementById("hidden-select"),
  featured: document.getElementById("featured"),
  info: document.getElementById("info"),
  refresh: document.getElementById("refresh"),
  clearAll: document.getElementById("clear-all"),
  updated: document.getElementById("updated"),
  message: document.getElementById("message"),
  party: document.getElementById("party"),
  tooltip: document.getElementById("tooltip"),
  picker: document.getElementById("picker"),
  pickerSearch: document.getElementById("picker-search"),
  pickerList: document.getElementById("picker-list"),
  rollMenu: document.getElementById("roll-menu"),
  dice: document.getElementById("dice"),
  diceOpen: document.getElementById("dice-open"),
  diceClose: document.getElementById("dice-close"),
  diceLog: document.getElementById("dice-log"),
  diceClearLog: document.getElementById("dice-clear-log"),
  diceModes: document.getElementById("dice-modes"),
  diceTray: document.getElementById("dice-tray"),
  diceModifier: document.getElementById("dice-modifier"),
  diceReset: document.getElementById("dice-reset"),
  diceRoll: document.getElementById("dice-roll"),
};

const state = {
  /** The slot each lasting spell was last cast with, by character and spell. Forgotten on reload. */
  lastCast: new Map(),
  catalog: null,
  byId: new Map(),
  campaignId: null,
  members: [],
  featuredId: null,
  /** Key of the item whose details are open, such as "spell:Bless". */
  infoKey: null,
  pickerFor: null,
  loading: false,
  /** Use counters being saved to D&D Beyond: key -> number used. */
  unsaved: new Map(),
  /** Goes up with each use change, so a sheet fetched before it isn't shown. */
  changes: 0,
  reloadWhenSaved: false,
  /** A spell is being cast, so slot counts are about to change. */
  casting: false,
};

// ---------------------------------------------------------------------------
// API

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body;
}

function showMessage(text) {
  els.message.textContent = text;
  els.message.hidden = !text;
}

// ---------------------------------------------------------------------------
// Rendering helpers

function svgIcon(name, className = "icon") {
  return svgPath(ICONS[name] || "", 512, className);
}

function svgPath(d, size, className) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", `0 0 ${size} ${size}`);
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", d);
  path.setAttribute("fill", "currentColor");
  svg.appendChild(path);
  return svg;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function initials(name) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

// Scratches, blood and cracks drawn over the portrait. CSS shows the layers
// that fit the character's current state.
const WOUNDS_SVG = `
<svg class="wounds" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
  <g class="w-scratch">
    <path d="M70 18 L52 52" /><path d="M77 23 L58 58" /><path d="M83 29 L66 61" />
  </g>
  <g class="w-blood">
    <path d="M6 100 C4 88 10 84 14 86 C18 78 26 82 24 90 C30 88 34 94 30 100 Z" />
    <circle cx="22" cy="76" r="2.2" /><circle cx="30" cy="82" r="1.4" /><circle cx="12" cy="72" r="1.6" />
    <path d="M60 56 C59 62 61 66 60 72 C62 66 63 62 61 56 Z" />
  </g>
  <g class="w-blood-heavy">
    <path d="M100 0 C90 2 86 10 92 14 C84 18 88 28 96 24 C96 32 100 34 100 34 Z" />
    <circle cx="84" cy="30" r="2.4" /><circle cx="78" cy="22" r="1.5" />
    <path d="M40 100 C42 92 50 90 52 96 C56 90 64 94 62 100 Z" />
    <path d="M14 0 C16 6 13 12 15 18 C18 12 18 6 20 0 Z" />
  </g>
  <g class="w-crack">
    <path d="M0 38 L14 44 L10 52 L24 60 L20 70" />
    <path d="M14 44 L22 40" />
    <path d="M100 64 L88 60 L90 52 L78 48" />
  </g>
</svg>`;

function portraitSrc(member) {
  const custom = member.customPortraits || {};
  return custom[member.hpState] || custom.default || member.portraitUrl || null;
}

// ---------------------------------------------------------------------------
// Cards

function iconButton(def, { lit = true, removable = false, fromSheet = false, onClick } = {}) {
  const btn = el("button", `fx tone-${def.tone}${lit ? " lit" : ""}${def.kind === "lamp" ? " lamp" : ""}${fromSheet ? " from-sheet" : ""}`);
  btn.type = "button";
  btn.setAttribute("aria-label", def.name);
  btn.dataset.tip = def.id;
  btn.dataset.tipExtra = fromSheet
    ? "From the D&D Beyond sheet. Click to remove it there too."
    : def.kind === "lamp"
      ? lit ? "Click to switch off." : "Click to switch on."
      : removable ? "Click to remove." : "";
  btn.appendChild(svgIcon(def.icon));
  if (onClick) btn.addEventListener("click", onClick);
  else btn.disabled = true;
  return btn;
}

function makePortrait(member) {
  const frame = el("div", "portrait");
  const src = portraitSrc(member);
  if (src) {
    const img = el("img");
    img.src = src;
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => img.replaceWith(el("div", "portrait-placeholder", initials(member.name))));
    frame.appendChild(img);
  } else {
    frame.appendChild(el("div", "portrait-placeholder", initials(member.name)));
  }
  frame.insertAdjacentHTML("beforeend", WOUNDS_SVG);
  frame.appendChild(el("div", "vignette"));
  return frame;
}

function lampButton(member, lamp) {
  return iconButton(lamp, {
    lit: Boolean(member.effects.lamps[lamp.id]),
    onClick: () => change(member, { action: "toggle-lamp", lamp: lamp.id }),
  });
}

function makeLamps(member) {
  const lamps = el("div", "lamps");
  lamps.append(...state.catalog.lamps.map((lamp) => lampButton(member, lamp)));
  return lamps;
}

/** Conditions and effects. `lamps` lists any lamps to put in front of them. */
function makeEffects(member, lamps = []) {
  const effects = el("div", "effects");
  effects.append(...lamps.map((lamp) => lampButton(member, lamp)));
  const shown = new Set();
  for (const cond of member.conditions) {
    const def = state.catalog.conditions.find((c) => c.ddbConditionId === cond.id);
    if (!def) continue;
    shown.add(def.id);
    const label = cond.level ? { ...def, name: `${def.name} ${cond.level}` } : def;
    effects.appendChild(iconButton(label, { fromSheet: true, onClick: () => removeFromSheet(member, def) }));
  }
  if (member.inspiration) {
    const def = state.byId.get("inspiration");
    shown.add(def.id);
    effects.appendChild(iconButton(def, { fromSheet: true, onClick: () => removeFromSheet(member, def) }));
  }
  for (const id of member.effects.effects) {
    const def = state.byId.get(id);
    if (!def || shown.has(id)) continue;
    effects.appendChild(iconButton(def, {
      removable: true,
      onClick: () => change(member, { action: "remove", effect: id }),
    }));
  }
  const add = el("button", "fx add", "+");
  add.type = "button";
  add.setAttribute("aria-label", `Add an effect to ${member.name}`);
  add.addEventListener("click", (e) => {
    e.stopPropagation();
    openPicker(member, add);
  });
  effects.appendChild(add);
  return effects;
}

function actionButton(label, title, onClick) {
  const btn = el("button", "card-action", label);
  btn.type = "button";
  btn.title = title;
  btn.setAttribute("aria-label", title);
  btn.addEventListener("click", onClick);
  return btn;
}

function makePlate(member) {
  // Name across the top. How hurt they are shows only on the portrait.
  const plate = el("div", "plate");
  plate.appendChild(el("h2", "name", member.name));
  if (member.race) plate.appendChild(el("span", "sub", member.race));
  return plate;
}

/** Opens the character's sheet on D&D Beyond in a new tab. */
function sheetLink(member) {
  const link = el("a", "sheet-link");
  // Demo characters aren't on D&D Beyond, so their link goes to the list of your own.
  link.href = `https://www.dndbeyond.com/characters${state.catalog.demo ? "" : `/${member.id}`}`;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.title = "Open the character sheet on D&D Beyond";
  link.setAttribute("aria-label", `${member.name} on D&D Beyond`);
  link.appendChild(svgPath(DND_AMPERSAND, 24, "icon"));
  return link;
}

function renderCard(member) {
  const card = el("article", "card");
  card.dataset.hp = member.hpState;
  card.dataset.id = member.id;

  const actions = el("div", "card-actions");
  if (!member.unavailable) {
    actions.appendChild(actionButton("Feature", `Show ${member.name} in the big panel`, () => setFeatured(member.id)));
  }
  actions.appendChild(actionButton("Hide", `Hide ${member.name} from the display`, () => setHidden(member, true)));
  card.appendChild(actions);
  card.appendChild(makePlate(member));

  const body = el("div", "card-body");
  body.appendChild(makePortrait(member));
  card.appendChild(body);

  if (member.unavailable) {
    card.classList.add("unavailable");
    body.appendChild(el("p", "unavailable-note", member.unavailable));
    return card;
  }

  // Permanent lamps in a column beside the portrait, then the effects area.
  body.appendChild(makeLamps(member));
  body.appendChild(makeEffects(member));
  return card;
}

/**
 * A section that folds behind a clickable title bar. `id` must be unique: each
 * section's open or closed state is remembered under it across refreshes and
 * reloads. Sections start closed unless `open` is true. Nodes in `bar` sit at
 * the right of the title bar, visible either way; clicking them doesn't fold it.
 */
function collapsible(id, title, content, { open = false, bar = [] } = {}) {
  const key = `party.section.${id}`;
  const saved = localStorage.getItem(key);
  const section = el("details", "section");
  section.open = saved === null ? open : saved === "open";
  section.addEventListener("toggle", () => {
    localStorage.setItem(key, section.open ? "open" : "closed");
  });
  const summary = el("summary", "section-title", title);
  if (bar.length > 0) {
    const extras = el("div", "section-bar");
    extras.append(...bar);
    extras.addEventListener("click", (e) => e.preventDefault());
    summary.appendChild(extras);
  }
  section.appendChild(summary);
  const body = el("div", "section-body");
  body.appendChild(content);
  section.appendChild(body);
  return section;
}

function signed(n) {
  return n >= 0 ? `+${n}` : `−${Math.abs(n)}`;
}

const PROF_LABEL = { expertise: "Expertise", proficient: "Proficient", half: "Half proficiency", none: "" };

// ---------------------------------------------------------------------------
// Information panel
//
// Anything in the featured panel can open details here: call infoTarget(node,
// key, build) on it, where build() returns { title, subtitle, facts, html, text }.
// Entries are rebuilt on every render, so open details follow the sheet.

const infoEntries = new Map();

function infoTarget(node, key, build) {
  infoEntries.set(key, build);
  node.dataset.info = key;
  node.classList.add("info-target");
  node.addEventListener("click", () => {
    state.infoKey = state.infoKey === key ? null : key;
    renderInfo();
  });
  return node;
}

/** Conditions and effects on a character, from the sheet and from this page. */
function activeEffects(member) {
  const active = new Map();
  for (const id of member.effects.effects) active.set(id, { def: state.byId.get(id), level: null });
  for (const { id, level } of member.conditions) {
    const def = state.catalog.conditions.find((c) => c.ddbConditionId === id);
    if (def) active.set(def.id, { def, level });
  }
  return [...active.values()].filter(({ def }) => def);
}

/** Lines for the hover details that say what gives advantage or disadvantage. */
function noteFacts(notes) {
  const always = notes.filter((n) => !n.when);
  const names = (mode) => always.filter((n) => n.mode === mode).map((n) => n.source).join(", ");
  return [
    ["Advantage", names("advantage")],
    ["Disadvantage", names("disadvantage")],
    ["Rolls as", rollMode(notes).canceled && "Normal, they cancel out"],
    ...notes.filter((n) => n.when).map((n) => ["Situational", `${n.mode === "advantage" ? "Advantage" : "Disadvantage"} from ${n.source}: ${n.when}`]),
  ];
}

const ROLL_MARKS = { advantage: ["▲", "Advantage"], disadvantage: ["▼", "Disadvantage"] };

/**
 * Makes a node roll a d20 plus `bonus` when clicked, as `label` in the dice
 * window. `notes` say what gives it advantage or disadvantage: that is applied
 * to the roll and marked on the node. Details, from build() as in infoTarget,
 * show on hover.
 */
function rollTarget(node, key, label, bonus, notes, build) {
  infoEntries.set(key, () => {
    const info = build();
    return { ...info, facts: [...(info.facts ?? []), ...noteFacts(notes)] };
  });
  const [symbol, name] = ROLL_MARKS[rollMode(notes).mode] ?? [];
  if (symbol) {
    const mark = el("span", `roll-mark ${rollMode(notes).mode}`, symbol);
    mark.setAttribute("role", "img");
    mark.setAttribute("aria-label", name);
    node.appendChild(mark);
  }
  node.dataset.tipKey = key;
  node.dataset.tipInfo = "Click to roll. Right-click to choose advantage or disadvantage.";
  node.classList.add("info-target");
  node.addEventListener("click", () => rollCheck(label, bonus, notes));
  node.addEventListener("contextmenu", (e) => openRollMenu(e, label, rollMode(notes).mode, (mode) => rollCheck(label, bonus, notes, mode)));
  return node;
}

const SAFE_TAGS = new Set([
  "P", "BR", "STRONG", "B", "EM", "I", "UL", "OL", "LI", "H3", "H4", "H5", "SPAN", "DIV",
  "TABLE", "THEAD", "TBODY", "TR", "TH", "TD", "CAPTION",
]);
const DROP_TAGS = new Set(["SCRIPT", "STYLE", "IFRAME", "OBJECT", "TEMPLATE", "NOSCRIPT"]);

/** Copies D&D Beyond HTML, keeping plain formatting only: no attributes, links or scripts. */
function safeHtml(html) {
  const copy = (from, to) => {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        to.appendChild(document.createTextNode(node.data));
      } else if (node.nodeType === Node.ELEMENT_NODE && !DROP_TAGS.has(node.tagName.toUpperCase())) {
        const keep = SAFE_TAGS.has(node.tagName);
        const target = keep ? to.appendChild(document.createElement(node.tagName)) : to;
        copy(node, target);
      }
    }
  };
  const out = el("div", "info-body");
  copy(new DOMParser().parseFromString(html, "text/html").body, out);
  return out;
}

/** Label and value pairs, leaving out empty values. Gives nothing when all are empty. */
function makeFacts(facts) {
  const shown = facts.filter(([, value]) => value);
  if (shown.length === 0) return [];
  const list = el("dl", "info-facts");
  for (const [label, value] of shown) list.append(el("dt", "", label), el("dd", "", value));
  return [list];
}

function renderInfo() {
  const build = infoEntries.get(state.infoKey);
  if (!build) state.infoKey = null;
  for (const node of els.featured.querySelectorAll("[data-info]")) {
    node.setAttribute("aria-pressed", String(node.dataset.info === state.infoKey));
  }
  els.info.classList.toggle("open", Boolean(build));
  els.info.hidden = infoEntries.size === 0;
  if (!build) {
    els.info.replaceChildren(el("p", "info-empty", "Click a spell, feature or number to see its details here."));
    return;
  }

  const { title, subtitle, facts = [], html, text } = build();
  // Keep the reading position when a refresh redraws the same details.
  const previous = els.info.querySelector(".info-panel");
  const scroll = previous?.dataset.key === state.infoKey ? previous.scrollTop : 0;

  const panel = el("article", "info-panel");
  panel.dataset.key = state.infoKey;
  const close = el("button", "info-close", "×");
  close.type = "button";
  close.setAttribute("aria-label", "Close details");
  close.addEventListener("click", () => {
    state.infoKey = null;
    renderInfo();
  });
  panel.appendChild(close);
  panel.appendChild(el("h2", "info-title", title));
  if (subtitle) panel.appendChild(el("p", "info-subtitle", subtitle));
  panel.append(...makeFacts(facts));
  if (html) panel.appendChild(safeHtml(html));
  if (text) panel.appendChild(el("p", "info-body", text));
  els.info.replaceChildren(panel);
  panel.scrollTop = scroll;
}

function spellInfo(spell, level, member) {
  const d = spell.details;
  const casting = member.stats?.spellcasting ?? [];
  const only = casting.length === 1 ? casting[0] : null;
  const kind = level === 0 ? `${d.school} cantrip` : `${LEVEL_NAMES[level].replace(" Level", "-level")} ${d.school.toLowerCase()}`;
  return {
    title: spell.name,
    badges: spellBadges(spell),
    subtitle: kind + (spell.ritual ? " (ritual)" : ""),
    facts: [
      ["Casting time", d.castingTime],
      ["Range", d.range],
      ["Components", d.components],
      ["Duration", d.duration],
      ["Save", d.save && (only ? `${d.save}, DC ${only.saveDc}` : d.save)],
      ["Attack", d.attackRoll && (only ? `${signed(only.attack)} to hit` : "Spell attack roll")],
      ["Prepared", spell.alwaysPrepared && "Always"],
    ],
    html: d.description,
  };
}

const ABILITY_USES = {
  STR: "Physical power: lifting, breaking, climbing, and most melee attacks.",
  DEX: "Agility and reflexes: dodging, balance, stealth, ranged attacks, and usually AC and initiative.",
  CON: "Health and stamina: hit points, and saves to keep concentration when damaged.",
  INT: "Memory and reasoning: recalling lore, investigating, and wizard and artificer magic.",
  WIS: "Awareness and insight: noticing things, reading people, and cleric, druid and ranger magic.",
  CHA: "Force of personality: persuading, deceiving, and bard, paladin, sorcerer and warlock magic.",
};

const SKILL_USES = {
  Acrobatics: "Keep your balance, tumble, or squirm out of a tricky spot.",
  "Animal Handling": "Calm or control an animal, or read what it intends.",
  Arcana: "Recall lore about spells, magic items, symbols and the planes.",
  Athletics: "Climb, jump, swim, grapple or shove.",
  Deception: "Hide the truth with words or actions.",
  History: "Recall past events, legendary people, kingdoms and wars.",
  Insight: "Work out someone's true intentions, or spot a lie.",
  Intimidation: "Influence someone through threats or hostility.",
  Investigation: "Search for clues and draw conclusions from them.",
  Medicine: "Stabilize the dying or diagnose an illness.",
  Nature: "Recall lore about terrain, plants, animals and weather.",
  Perception: "Spot, hear or otherwise notice something.",
  Performance: "Entertain with music, dance, acting or storytelling.",
  Persuasion: "Influence someone with tact, good manners or honesty.",
  Religion: "Recall lore about gods, rites, holy symbols and cults.",
  "Sleight of Hand": "Pick a pocket, palm an object or do a trick with your hands.",
  Stealth: "Hide, move silently or slip away unnoticed.",
  Survival: "Follow tracks, hunt, find your way and avoid natural hazards.",
};

/** Adds an "Other bonuses" line when the listed parts don't add up to the total. */
function breakdown(total, parts) {
  const rest = total - parts.reduce((sum, [, value]) => sum + value, 0);
  const lines = parts.filter(([, value]) => value !== 0).map(([label, value]) => [label, signed(value)]);
  if (rest !== 0) lines.push(["Other bonuses", signed(rest)]);
  return lines;
}

function abilityInfo(a) {
  return {
    title: a.name,
    subtitle: `Score ${a.score}, modifier ${signed(a.mod)}`,
    text: ABILITY_USES[a.abbr],
  };
}

function saveInfo(a, stats) {
  return {
    title: `${a.name} Save`,
    subtitle: `Saving throw, ${signed(a.save)}`,
    facts: breakdown(a.save, [[`${a.abbr} modifier`, a.mod], ["Proficiency", a.saveProficient ? stats.proficiencyBonus : 0]]),
  };
}

function skillInfo(s, stats) {
  const ability = stats.abilities.find((a) => a.abbr === s.ability);
  const pb = stats.proficiencyBonus;
  const prof = { expertise: pb * 2, proficient: pb, half: Math.floor(pb / 2), none: 0 }[s.proficiency];
  return {
    title: s.name,
    subtitle: `${ability.name} check, ${signed(s.bonus)}`,
    facts: breakdown(s.bonus, [[`${s.ability} modifier`, ability.mod], [PROF_LABEL[s.proficiency] || "Proficiency", prof]]),
    text: SKILL_USES[s.name],
  };
}

/** A row of small value-and-label badges. Each may carry details for the information panel. */
function makeChips(entries) {
  const chips = el("div", "chips");
  for (const [label, value, info] of entries) {
    const chip = el("button", "chip");
    chip.type = "button";
    infoTarget(chip, `stat:${label}`, () => ({ title: label, subtitle: value, ...info }));
    chip.appendChild(el("span", "chip-value", value));
    chip.appendChild(el("span", "chip-label", label));
    chips.appendChild(chip);
  }
  return chips;
}

/** Current, maximum and temporary hit points. Right-click to change them. */
function makeHp(member) {
  const { current, max, temp } = member.hp;
  const chip = el("button", "chip hp");
  chip.type = "button";
  infoTarget(chip, "stat:HP", () => ({
    title: "Hit Points",
    subtitle: `${current} of ${max}`,
    facts: [["Current", String(current)], ["Maximum", String(max)], ["Temporary", String(temp)]],
    text: "Damage uses up temporary hit points first. Healing doesn't restore them.",
  }));
  chip.dataset.tipInfo = "Right-click to heal, damage or set temporary hit points.";
  chip.addEventListener("contextmenu", (e) => openHpMenu(e, member));
  chip.append(
    el("span", "chip-value", `${current}/${max}`),
    el("span", "chip-label", "HP"),
    el("span", `chip-value hp-temp${temp > 0 ? " active" : ""}`, String(temp)),
    el("span", "chip-label", "Temp"),
  );
  return chip;
}

const LEVEL_NAMES = ["Cantrips", "1st Level", "2nd Level", "3rd Level", "4th Level", "5th Level", "6th Level", "7th Level", "8th Level", "9th Level"];

/** More uses than this show as a count alone, such as a pool of 35 points. */
const MAX_PIPS = 10;

/**
 * Pips and a count. Filled pips are available, hollow ones are used. Clicking a
 * filled pip spends one and a hollow pip restores one, on the sheet too.
 */
function makeSlots(member, count, target, label, what) {
  const { total, used } = count;
  const left = total - used;
  const slots = el("div", "slots");
  slots.appendChild(el("span", "slot-label", label));
  if (total <= MAX_PIPS) {
    const pips = el("span", "pips");
    for (let i = 0; i < total; i++) {
      const available = i < left;
      const pip = el("button", available ? "pip" : "pip used");
      pip.type = "button";
      pip.title = available ? "Click to use one" : "Click to restore one";
      pip.setAttribute("aria-label", `${what}: ${available ? "use" : "restore"} one`);
      pip.dataset.pip = `${useKey(member, target)}:${i}`;
      pip.addEventListener("click", () => {
        setUses(member, count, target, available ? used + 1 : used - 1);
        // The redraw replaced this pip, so give keyboard users their place back.
        els.featured.querySelector(`[data-pip="${CSS.escape(pip.dataset.pip)}"]`)?.focus({ preventScroll: true });
      });
      pips.appendChild(pip);
    }
    slots.appendChild(pips);
  }
  slots.appendChild(el("span", "slot-count", `${left} available, ${used} used`));
  return slots;
}

/** Icons on a spell's corner: how it is cast, then concentration and ritual. Null when it has none. */
function spellBadges(spell) {
  const shown = [
    spell.quick === "bonus" && ["extra-time", "Bonus action"],
    spell.quick === "reaction" && ["shield-reflect", "Reaction"],
    spell.concentration && ["brain", "Concentration"],
    spell.ritual && ["spell-book", "Ritual"],
  ].filter(Boolean);
  if (shown.length === 0) return null;
  const badges = el("span", "spell-badges");
  for (const [icon, name] of shown) {
    const badge = el("span", `spell-badge ${icon}`);
    badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", name);
    badge.appendChild(svgIcon(icon));
    badges.appendChild(badge);
  }
  return badges;
}

function makeSpells(member) {
  const list = el("div", "spells");
  for (const { level, slots, pactSlots, spells } of member.spells) {
    const group = el("div", "spell-level");
    const head = el("div", "spell-level-head");
    head.appendChild(el("h3", "spell-level-name", LEVEL_NAMES[level]));
    if (slots) head.appendChild(makeSlots(member, slots, { kind: "slot", level }, "Slots", `${LEVEL_NAMES[level]} slots`));
    if (pactSlots) head.appendChild(makeSlots(member, pactSlots, { kind: "pact", level }, "Pact slots", `${LEVEL_NAMES[level]} pact slots`));
    group.appendChild(head);

    const names = el("div", "spell-names");
    for (const spell of spells) {
      const item = el("button", `spell${spell.alwaysPrepared ? " always" : ""}`, spell.name);
      const concentrating = member.effects.lamps.concentration && member.effects.concentratingOn === spell.name;
      if (concentrating) item.classList.add("concentrating");
      item.type = "button";
      infoTarget(item, `spell:${spell.name}`, () => spellInfo(spell, level, member));
      item.dataset.tipInfo = `${concentrating ? "Concentrating on this. " : ""}Click for the full description. Right-click to cast.`;
      item.addEventListener("contextmenu", (e) => openCastMenu(e, member, spell, level));
      const badges = spellBadges(spell);
      if (badges) item.appendChild(badges);
      names.appendChild(item);
    }
    if (spells.length === 0) names.appendChild(el("span", "spells-none", "Nothing prepared"));
    group.appendChild(names);
    list.appendChild(group);
  }
  if (member.subclassSpellsMissing) {
    list.appendChild(el("p", "spells-none", "Couldn't load subclass spells (such as domain spells) from D&D Beyond, so they may be missing here."));
  }
  return list;
}

function makeFeatures(member) {
  const list = el("div", "features");
  for (const { title, features } of member.features) {
    const group = el("div", "spell-level");
    group.appendChild(el("h3", "spell-level-name", title));

    const button = (feature, className) => {
      const node = el("button", className, feature.name);
      node.type = "button";
      return infoTarget(node, `feature:${title}:${feature.name}`, () => ({
        title: feature.name,
        subtitle: feature.origin,
        facts: feature.uses
          ? [["Uses", `${feature.uses.total - feature.uses.used} of ${feature.uses.total} available`], ["Comes back", feature.uses.resets]]
          : [],
        html: feature.description,
      }));
    };

    // Limited features get a row each with their uses; the rest sit together below.
    for (const feature of features.filter((f) => f.uses)) {
      const row = el("div", "feature-row");
      row.appendChild(button(feature, "spell"));
      const { id, entityTypeId, resets } = feature.uses;
      row.appendChild(makeSlots(member, feature.uses, { kind: "feature", id, entityTypeId }, resets ?? "", feature.name));
      group.appendChild(row);
    }
    const rest = features.filter((f) => !f.uses);
    if (rest.length) {
      const names = el("div", "spell-names");
      for (const feature of rest) names.appendChild(button(feature, "spell"));
      group.appendChild(names);
    }
    list.appendChild(group);
  }
  return list;
}

function renderFeatured(member) {
  const panel = el("article", "featured card");
  panel.dataset.hp = member.hpState;
  panel.dataset.id = member.id;

  // Name on the left; class over race on the right, both within the name's height.
  const plate = el("div", "plate");
  const actions = el("div", "card-actions");
  // An arrow toward the column, floating in the card's left margin.
  actions.appendChild(actionButton("◀\uFE0E", `Put ${member.name} back in the column`, () => setFeatured(null)));
  panel.appendChild(actions);
  const about = el("div", "about");
  if (member.classes) about.appendChild(el("span", "", member.classes));
  if (member.race) about.appendChild(el("span", "race", member.race));
  plate.append(sheetLink(member), el("h2", "name", member.name), about);
  panel.appendChild(plate);

  const top = el("div", "featured-top");
  const portrait = makePortrait(member);
  // No lamp column here: Concentrating sits with the effects, and the other lamps are for party cards.
  top.append(portrait, makeEffects(member, state.catalog.lamps.filter((l) => l.id === "concentration")));
  panel.appendChild(top);

  const stats = member.stats;
  if (!stats) return panel;

  // Beside the portrait, above the effects.
  const numbers = makeChips([
    ["AC", String(stats.ac), { title: "Armor Class", text: "An attack hits when its total equals or beats this number. Includes equipped armor, shield and magic items, but not effects added on this page." }],
    ["Initiative", signed(stats.initiative), {
      facts: breakdown(stats.initiative, [["DEX modifier", stats.abilities[1].mod]]),
      text: "Added to the d20 roll that sets turn order in combat.",
    }],
    ...stats.speeds.map((s) => [s.kind === "walk" ? "Speed" : `${s.kind[0].toUpperCase()}${s.kind.slice(1)} Speed`, `${s.feet} ft`, {
      facts: [["Squares", String(Math.floor(s.feet / 5))], ["With Dash", `${s.feet * 2} ft`]],
      text: "How far the character can move on their turn.",
    }]),
  ]);
  if (member.hp) numbers.prepend(makeHp(member));
  portrait.after(numbers);
  const spellChips = stats.spellcasting.map((s) => {
    // Name the class only when there is more than one to tell apart.
    const prefix = stats.spellcasting.length > 1 ? `${s.className} ` : "";
    const pb = stats.proficiencyBonus;
    const parts = [[`${s.ability} modifier`, s.mod], ["Proficiency", pb]];
    return makeChips([
      [`${prefix}Modifier`, signed(s.mod), { title: `${prefix}Spell Modifier`, text: `${s.className} spells use the ${s.ability} modifier, including for healing spells that add it.` }],
      [`${prefix}Attack`, signed(s.attack), { title: `${prefix}Spell Attack`, facts: breakdown(s.attack, parts), text: "Added to the d20 roll for spells that make an attack." }],
      [`${prefix}Save`, String(s.saveDc), {
        title: `${prefix}Spell Save DC`,
        facts: [["Base", "8"], ...breakdown(s.saveDc - 8, parts)],
        text: "Targets must roll this number or higher on their save to resist the character's spells.",
      }],
    ]);
  });

  const active = activeEffects(member);
  const abilities = el("div", "abilities");
  for (const a of stats.abilities) {
    const box = el("div", "ability");
    const check = el("button", "ability-check");
    check.type = "button";
    check.appendChild(el("span", "ability-abbr", a.abbr));
    check.appendChild(el("span", "ability-mod", signed(a.mod)));
    check.appendChild(el("span", "ability-score", String(a.score)));
    rollTarget(check, `ability:${a.abbr}`, `${a.name} check`, a.mod, [...a.checkNotes, ...effectNotes(active, "check", a.abbr)], () => abilityInfo(a));
    box.appendChild(check);
    const save = el("button", `ability-save${a.saveProficient ? " prof" : ""}`);
    save.type = "button";
    save.appendChild(el("span", "dot"));
    save.appendChild(el("span", "", `Save ${signed(a.save)}`));
    rollTarget(save, `save:${a.abbr}`, `${a.name} save`, a.save, [...a.saveNotes, ...effectNotes(active, "save", a.abbr)], () => saveInfo(a, stats));
    box.appendChild(save);
    abilities.appendChild(box);
  }
  // Under the effects, down to the portrait's bottom edge.
  top.appendChild(abilities);

  const skills = el("div", "skills");
  for (const s of stats.skills) {
    const row = el("button", `skill ${s.proficiency}`);
    row.type = "button";
    row.appendChild(el("span", "dot"));
    row.appendChild(el("span", "skill-bonus", signed(s.bonus)));
    row.appendChild(el("span", "skill-name", s.name));
    rollTarget(row, `skill:${s.name}`, `${s.name} check`, s.bonus, [...s.notes, ...effectNotes(active, "check", s.ability)], () => skillInfo(s, stats));
    row.appendChild(el("span", "skill-ability", s.ability));
    skills.appendChild(row);
  }
  const proficiency = makeChips([
    ["Proficiency", signed(stats.proficiencyBonus), {
      title: "Proficiency Bonus",
      text: "Added to attacks, saves, skills and tools the character is proficient with, and to spell attacks and save DC. It grows with level.",
    }],
  ]);
  panel.appendChild(collapsible("skills", "Skills", skills, { bar: [proficiency] }));

  if (member.spells?.length) {
    panel.appendChild(collapsible("spells", "Spells", makeSpells(member), { bar: spellChips }));
  }
  if (member.features?.length) {
    panel.appendChild(collapsible("features", "Features & Traits", makeFeatures(member)));
  }
  return panel;
}

function renderHiddenSelect() {
  const hidden = state.members.filter((m) => m.hidden);
  els.hiddenSelect.hidden = hidden.length === 0;
  const head = el("option", "", `Hidden (${hidden.length})`);
  head.value = "";
  els.hiddenSelect.replaceChildren(
    head,
    ...hidden.map((m) => {
      const o = el("option", "", `Show ${m.name}`);
      o.value = m.id;
      return o;
    }),
  );
  els.hiddenSelect.value = "";
}

function render() {
  renderHiddenSelect();
  const featured = state.members.find((m) => m.id === state.featuredId && !m.hidden && !m.unavailable);
  els.party.replaceChildren(...state.members.filter((m) => !m.hidden && m !== featured).map(renderCard));
  infoEntries.clear();
  els.featured.replaceChildren(
    featured ? renderFeatured(featured) : el("p", "featured-empty", TOUCH ? "Tap Feature on a card to show that character here." : "Hover over a card and click Feature to show that character here."),
  );
  renderInfo();
  if (state.members.length === 0 && state.campaignId && !state.loading) {
    els.party.appendChild(el("p", "empty", "No characters in this campaign yet."));
  }
}

// ---------------------------------------------------------------------------
// Changes

async function change(member, body) {
  try {
    member.effects = await api(`/api/campaigns/${state.campaignId}/members/${member.id}/effects`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    hideTooltip();
    render();
  } catch (err) {
    showMessage(err.message);
  }
}

async function setFeatured(characterId) {
  try {
    await api(`/api/campaigns/${state.campaignId}/featured`, {
      method: "POST",
      body: JSON.stringify({ characterId }),
    });
    state.featuredId = characterId;
    state.infoKey = null;
    hideTooltip();
    render();
    // Subclass spells are only looked up for the featured character.
    if (characterId !== null) loadParty(false);
  } catch (err) {
    showMessage(err.message);
  }
}

async function setHidden(member, hidden) {
  try {
    await api(`/api/campaigns/${state.campaignId}/members/${member.id}/hidden`, {
      method: "POST",
      body: JSON.stringify({ hidden }),
    });
    hideTooltip();
    // Reload so a character coming back gets a fresh sheet.
    if (hidden) {
      member.hidden = true;
      render();
    } else {
      await loadParty(true);
    }
  } catch (err) {
    showMessage(err.message);
  }
}

els.hiddenSelect.addEventListener("change", () => {
  const member = state.members.find((m) => m.id === Number(els.hiddenSelect.value));
  if (member) setHidden(member, false);
});

async function removeFromSheet(member, def) {
  try {
    await api(`/api/campaigns/${state.campaignId}/members/${member.id}/sheet-remove`, {
      method: "POST",
      body: JSON.stringify({ effect: def.id }),
    });
    hideTooltip();
    await loadParty(true);
  } catch (err) {
    showMessage(err.message);
  }
}

function useKey(member, target) {
  return [member.id, target.kind, target.level ?? `${target.id}-${target.entityTypeId}`].join(":");
}

/**
 * Shows the new count at once, then saves it to D&D Beyond. Quick clicks on one
 * counter are saved one at a time, skipping counts that were already replaced.
 */
async function setUses(member, count, target, used) {
  if (state.casting) return;
  const key = useKey(member, target);
  const campaignId = state.campaignId;
  const saving = state.unsaved.has(key);
  let saved = count.used;
  count.used = used;
  state.unsaved.set(key, used);
  state.changes++;
  render();
  if (saving) return;

  let problem = "";
  try {
    while (saved !== state.unsaved.get(key)) {
      const next = state.unsaved.get(key);
      await api(`/api/campaigns/${campaignId}/members/${member.id}/uses`, {
        method: "POST",
        body: JSON.stringify({ target, used: next }),
      });
      saved = next;
    }
  } catch (err) {
    problem = err.message;
    count.used = saved;
    render();
  }
  state.unsaved.delete(key);
  if (state.reloadWhenSaved && state.unsaved.size === 0) {
    state.reloadWhenSaved = false;
    await loadParty(true);
  }
  showMessage(problem);
}

let clearArmed = null;
els.clearAll.addEventListener("click", async () => {
  if (!state.campaignId) return;
  if (!clearArmed) {
    els.clearAll.textContent = "Click again to clear";
    els.clearAll.classList.add("armed");
    clearArmed = setTimeout(disarmClear, 4000);
    return;
  }
  disarmClear();
  try {
    await api(`/api/campaigns/${state.campaignId}/clear`, { method: "POST" });
    await loadParty(false);
  } catch (err) {
    showMessage(err.message);
  }
});

function disarmClear() {
  clearTimeout(clearArmed);
  clearArmed = null;
  els.clearAll.textContent = "Clear effects";
  els.clearAll.classList.remove("armed");
}

// ---------------------------------------------------------------------------
// Picker

function openPicker(member, anchor) {
  state.pickerFor = member;
  els.pickerSearch.value = "";
  renderPicker();
  els.picker.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = els.picker.offsetWidth;
  const h = els.picker.offsetHeight;
  const left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2));
  const top = r.bottom + 8 + h < window.innerHeight ? r.bottom + 8 : Math.max(8, r.top - h - 8);
  els.picker.style.left = `${left + window.scrollX}px`;
  els.picker.style.top = `${top + window.scrollY}px`;
  els.pickerSearch.focus();
}

function closePicker() {
  els.picker.hidden = true;
  state.pickerFor = null;
}

function renderPicker() {
  const member = state.pickerFor;
  if (!member) return;
  const q = els.pickerSearch.value.trim().toLowerCase();
  const have = new Set(member.effects.effects);
  const groups = [
    ["Spells", state.catalog.effects.filter((e) => e.kind === "spell")],
    ["Other", state.catalog.effects.filter((e) => e.kind === "state")],
    ["Conditions", state.catalog.conditions],
  ];
  const nodes = [];
  for (const [label, defs] of groups) {
    const matches = defs.filter((d) => !have.has(d.id) && (!q || d.name.toLowerCase().includes(q)));
    if (matches.length === 0) continue;
    nodes.push(el("div", "picker-group", label));
    for (const def of matches) {
      const row = el("button", `picker-row tone-${def.tone}`);
      row.type = "button";
      row.appendChild(svgIcon(def.icon));
      row.appendChild(el("span", "", def.name));
      row.addEventListener("click", () => {
        const target = state.pickerFor;
        closePicker();
        change(target, { action: "add", effect: def.id });
      });
      nodes.push(row);
    }
  }
  if (nodes.length === 0) nodes.push(el("div", "picker-empty", "Nothing matches."));
  els.pickerList.replaceChildren(...nodes);
}

els.pickerSearch.addEventListener("input", renderPicker);
els.pickerSearch.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closePicker();
  if (e.key === "Enter") els.pickerList.querySelector(".picker-row")?.click();
});
document.addEventListener("click", (e) => {
  if (!els.picker.hidden && !els.picker.contains(e.target)) closePicker();
});

// ---------------------------------------------------------------------------
// Tooltip

function hideTooltip() {
  els.tooltip.hidden = true;
}

/** Icons (data-tip) show their reminder. Info targets with data-tip-info show their title and facts. */
function tooltipContent(target) {
  if (target.dataset.tipInfo !== undefined) {
    // A tap already opens the details or rolls, so a popup would only be in the way.
    if (TOUCH) return null;
    const build = infoEntries.get(target.dataset.tipKey ?? target.dataset.info);
    if (!build) return null;
    const { title, subtitle, facts = [], text, badges } = build();
    const head = el("div", "tip-head");
    const titles = el("div", "tip-titles");
    titles.append(el("strong", "", title), el("span", "tip-subtitle", subtitle));
    head.append(titles, ...(badges ? [badges] : []));
    const body = [...makeFacts(facts), ...(text ? [el("span", "", text)] : [])];
    return [head, ...body, el("em", "", target.dataset.tipInfo)];
  }
  const def = state.byId.get(target.dataset.tip);
  if (!def) return null;
  const content = [el("strong", "", target.getAttribute("aria-label") || def.name), el("span", "", def.blurb)];
  if (target.dataset.tipExtra) content.push(el("em", "", target.dataset.tipExtra));
  return content;
}

document.addEventListener("mouseover", (e) => {
  const target = e.target.closest?.("[data-tip], [data-tip-info]");
  const content = target && tooltipContent(target);
  if (!content) return hideTooltip();
  els.tooltip.replaceChildren(...content);
  els.tooltip.hidden = false;
  const r = target.getBoundingClientRect();
  const w = els.tooltip.offsetWidth;
  const h = els.tooltip.offsetHeight;
  const left = Math.min(window.innerWidth - w - 8, Math.max(8, r.left + r.width / 2 - w / 2));
  const top = r.top - h - 10 > 0 ? r.top - h - 10 : r.bottom + 10;
  els.tooltip.style.left = `${left + window.scrollX}px`;
  els.tooltip.style.top = `${top + window.scrollY}px`;
});

// ---------------------------------------------------------------------------
// Dice

const MAX_DICE = 20;
const MAX_LOG = 30;
const ROLL_MODES = [["normal", "Normal"], ["advantage", "Advantage"], ["disadvantage", "Disadvantage"]];

const dice = {
  /** How many of each die to roll, by number of sides. */
  pool: {},
  mode: "normal",
  /** The pool was just rolled: picking another die starts a new pool. */
  rolled: false,
};

function showDice(open) {
  els.dice.hidden = !open;
  els.diceOpen.hidden = open;
  document.body.classList.toggle("dice-showing", open);
}

function diceModifier() {
  const n = Math.trunc(Number(els.diceModifier.value)) || 0;
  return Math.max(-99, Math.min(99, n));
}

function renderDice() {
  for (const btn of els.diceModes.children) btn.setAttribute("aria-pressed", String(btn.dataset.mode === dice.mode));
  for (const btn of els.diceTray.children) {
    const count = dice.pool[btn.dataset.sides] ?? 0;
    btn.classList.toggle("picked", count > 0);
    btn.querySelector(".die-count").textContent = count || "";
  }
  const text = formula(dice.pool);
  els.diceRoll.disabled = !text;
  els.diceRoll.textContent = text ? `Roll ${formula(dice.pool, diceModifier())}` : "Pick dice";
}

function addDie(sides, change) {
  if (dice.rolled && change > 0) resetPool();
  dice.rolled = false;
  dice.pool[sides] = Math.max(0, Math.min(MAX_DICE, (dice.pool[sides] ?? 0) + change));
  renderDice();
}

function resetPool() {
  dice.pool = {};
  dice.rolled = false;
  els.diceModifier.value = "0";
  renderDice();
}

/**
 * Rolls and shows the result. A lone d20 gets the advantage or disadvantage
 * from `notes` and from the button picked by hand, which is then used up. A
 * `forced` mode, from the right-click menu, replaces both.
 */
function rollAndLog(label, pool, modifier, notes = [], forced = null) {
  const picked = pool[20] === 1 ? dice.mode : "normal";
  if (picked !== "normal") dice.mode = "normal";
  addToLog(rollEntry(label, pool, modifier, notes, forced, picked).entry);
}

function rollEntry(label, pool, modifier, notes, forced, picked = "normal") {
  const { mode, canceled } = forced ? { mode: forced, canceled: false } : rollMode(notes, picked);
  const result = rollPool(pool, { modifier, mode });
  const sources = notes.filter((n) => !n.when && n.mode === mode).map((n) => n.source).join(", ");

  const remarks = [];
  if (mode !== "normal") remarks.push(sources ? `${mode} (${sources})` : mode);
  if (canceled) remarks.push("advantage and disadvantage cancel");
  if (result.natural) remarks.push(`natural ${result.natural}`);
  const entry = resultEntry(label, result, remarks);
  if (result.natural) entry.classList.add(result.natural === 20 ? "nat20" : "nat1");
  return { entry, result };
}

/** One roll in the log: its name and remarks, every die, and the total. */
function resultEntry(label, result, remarks = []) {
  const entry = el("article", "roll");
  const head = el("div", "roll-head");
  head.appendChild(el("span", "roll-label", label));
  for (const remark of remarks) head.appendChild(el("span", "roll-note", remark));
  entry.appendChild(head);
  entry.appendChild(el("span", "roll-total", String(result.total)));

  const parts = el("div", "roll-dice");
  for (const d of result.dice) {
    const die = el("span", `rolled-die${d.dropped ? " dropped" : ""}`);
    die.append(el("small", "", `d${d.sides}`), ` ${d.value}`);
    if (d.dropped) die.title = "Not counted";
    parts.appendChild(die);
  }
  if (result.modifier) parts.appendChild(el("span", "roll-modifier", signed(result.modifier)));
  entry.appendChild(parts);
  return entry;
}

function addToLog(entry) {
  els.diceLog.prepend(entry);
  while (els.diceLog.children.length > MAX_LOG) els.diceLog.lastElementChild.remove();
  els.diceLog.scrollTop = 0;
  showDice(true);
  renderDice();
}

function rollCheck(label, bonus, notes, forced) {
  hideTooltip();
  rollAndLog(label, { 20: 1 }, bonus, notes, forced);
}

/** Opens the right-click menu. `usual` is how a plain click would roll; `onPick` gets the chosen mode. */
function openRollMenu(event, label, usual, onPick) {
  event.preventDefault();
  hideTooltip();
  closePicker();
  const opener = document.activeElement;
  const items = ROLL_MODES.map(([mode, name]) => {
    const item = el("button", `roll-menu-item ${mode}`);
    item.type = "button";
    item.setAttribute("role", "menuitem");
    item.append(el("span", "roll-mark", ROLL_MARKS[mode]?.[0] ?? "•"), el("span", "", name));
    if (mode === usual && usual !== "normal") item.appendChild(el("small", "", "automatic"));
    item.addEventListener("click", () => {
      closeRollMenu();
      onPick(mode);
    });
    return item;
  });
  showMenu(event, label, items);
  els.rollMenu.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      closeRollMenu();
      opener?.focus?.({ preventScroll: true });
    }
  };
  items[0].focus({ preventScroll: true });
}

/** Fills the right-click menu and puts it at the pointer, inside the window. */
function showMenu(event, title, nodes, role = "menu") {
  els.rollMenu.setAttribute("role", role);
  els.rollMenu.setAttribute("aria-label", title);
  els.rollMenu.replaceChildren(el("div", "roll-menu-title", title), ...nodes);
  els.rollMenu.hidden = false;
  const { offsetWidth: w, offsetHeight: h } = els.rollMenu;
  els.rollMenu.style.left = `${Math.max(8, Math.min(event.clientX, window.innerWidth - w - 8))}px`;
  els.rollMenu.style.top = `${Math.max(8, Math.min(event.clientY, window.innerHeight - h - 8))}px`;
}

function closeRollMenu() {
  els.rollMenu.hidden = true;
}

document.addEventListener("pointerdown", (e) => {
  if (!els.rollMenu.contains(e.target)) closeRollMenu();
});
// Press and hold opens the right-click menu. Most tablet browsers do this
// themselves; where one doesn't, this does it a moment later.
const HOLD_MS = 600;
let hold = null;
const endHold = () => {
  clearTimeout(hold?.timer);
  hold = null;
};
document.addEventListener("pointerdown", (e) => {
  endHold();
  if (e.pointerType !== "touch") return;
  const { target, clientX, clientY } = e;
  hold = { clientX, clientY };
  hold.timer = setTimeout(() => {
    endHold();
    const opened = !target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }));
    if (!opened) return;
    // Lifting the finger would otherwise count as a tap as well, and take the focus from the menu.
    const swallow = (tap) => {
      tap.preventDefault();
      tap.stopPropagation();
    };
    const types = ["mousedown", "click"];
    for (const type of types) document.addEventListener(type, swallow, { capture: true });
    document.addEventListener("pointerdown", () => {
      for (const type of types) document.removeEventListener(type, swallow, { capture: true });
    }, { capture: true, once: true });
  }, HOLD_MS);
});
document.addEventListener("pointermove", (e) => {
  if (hold && Math.hypot(e.clientX - hold.clientX, e.clientY - hold.clientY) > 10) endHold();
});
for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, endHold);
document.addEventListener("contextmenu", (e) => {
  if (e.isTrusted) endHold();
}, { capture: true });

// A tablet's keyboard scrolls and resizes the page while a number is being typed in the menu.
const pageMoved = () => {
  if (!els.rollMenu.querySelector("input[type=number]")) closeRollMenu();
};
window.addEventListener("scroll", pageMoved, { passive: true });
window.addEventListener("resize", pageMoved);
els.rollMenu.addEventListener("contextmenu", (e) => e.preventDefault());

// ---------------------------------------------------------------------------
// Casting spells

const SLOT_NAMES = LEVEL_NAMES.map((name) => name.replace(" Level", ""));
const ROLL_KINDS = { damage: "Damage", healing: "Healing", temporary: "Temporary hit points" };

/** Ways to pay for a spell: free uses first, then slots from the lowest level, then as a ritual. */
function castWays(member, spell) {
  const { usesSlot, uses, baseLevel } = spell.cast;
  const ways = [];
  const add = (label, level, target, left) => ways.push({ label, level, target, left });
  if (uses) add("Free use", baseLevel, { kind: "feature", id: uses.id, entityTypeId: uses.entityTypeId }, uses.total - uses.used);
  if (usesSlot) {
    for (const { level, slots, pactSlots } of member.spells) {
      if (!spell.cast.levels[level] || level === 0) continue;
      if (pactSlots) add(`${SLOT_NAMES[level]} pact slot`, level, { kind: "pact", level }, pactSlots.total - pactSlots.used);
      if (slots) add(`${SLOT_NAMES[level]} slot`, level, { kind: "slot", level }, slots.total - slots.used);
    }
    if (spell.ritual) add("Ritual, no slot", baseLevel, null, Infinity);
  }
  return ways;
}

const leftText = (way) => (Number.isFinite(way.left) ? `${way.left} left` : "");

/** A titled row of choices. `entries` list { value, label, note, disabled, checked }. */
function choiceRow(title, name, type, entries) {
  const row = el("fieldset", "cast-choice");
  row.appendChild(el("legend", "", title));
  for (const { value, label, note, disabled, checked } of entries) {
    const option = el("label", "cast-option");
    const input = el("input");
    Object.assign(input, { type, name, value, disabled: Boolean(disabled), checked: Boolean(checked) });
    option.append(input, el("span", "", label));
    if (note) option.appendChild(el("small", "", note));
    row.appendChild(option);
  }
  return row;
}

/**
 * Opens the right-click menu for casting a spell. Slot levels are a radio
 * choice starting on the lowest one left. Below them are buttons that cast right
 * away: Normal, Advantage and Disadvantage for a spell attack, otherwise the
 * spell's dice when there are several (Toll the Dead), otherwise just Cast.
 *
 * A spell that lasts (Spiritual Weapon) gets a Cast button of its own that only
 * spends the slot. The other buttons then roll for free, as often as needed.
 */
function openCastMenu(event, member, spell, spellLevel) {
  event.preventDefault();
  if (state.casting) return;
  hideTooltip();
  closePicker();
  const opener = document.activeElement;
  const { cast } = spell;
  const ways = castWays(member, spell);
  const notes = effectNotes(activeEffects(member), "attack");
  const usual = rollMode(notes, dice.mode).mode;
  const isAttack = cast.attack !== null;
  // Every level of a spell offers the same choices, only with different dice.
  const { rolls: baseRolls } = cast.levels[cast.baseLevel];
  const optionRoll = isAttack ? -1 : baseRolls.findIndex((roll) => roll.choices.length > 1);

  // Start on the level a lasting spell was cast at, so its later rolls use the right dice.
  const castKey = `${member.id}:${spell.name}`;
  const lastLabel = cast.lasts ? state.lastCast.get(castKey) : undefined;
  const lastWay = ways.findIndex((w) => w.label === lastLabel);
  let justCast = false;

  const form = el("form", "cast-form");
  const picked = (name) => [...form.querySelectorAll(`[name="${name}"]:checked`)].map((input) => Number(input.value));
  const chosenWay = () => ways[picked("way")[0] ?? 0];

  const wayText = (way) => [way.label, leftText(way)].filter(Boolean).join(", ");
  let onlyWay = null;
  if (ways.length > 1) {
    const first = Math.max(0, lastWay >= 0 ? lastWay : ways.findIndex((w) => w.left > 0));
    // A lasting spell can still roll at a level with no slots left, since the slot may have gone on casting it.
    form.appendChild(choiceRow(cast.lasts ? "Level" : "Use", "way", "radio", ways.map((w, i) => ({
      value: i, label: w.label, note: leftText(w), disabled: w.left <= 0 && !cast.lasts, checked: i === first,
    }))));
  } else if (ways.length === 1) {
    onlyWay = form.appendChild(el("p", "cast-note", wayText(ways[0])));
  }
  baseRolls.forEach((roll, r) => {
    const title = ROLL_KINDS[roll.kind];
    if (roll.choices.length > 1 && r !== optionRoll) {
      form.appendChild(choiceRow(title, `roll-${r}`, "radio", roll.choices.map((c, i) => ({ value: i, label: c.label, checked: i === 0 }))));
    }
    if (roll.extras.length > 0) {
      form.appendChild(choiceRow(`Extra ${title.toLowerCase()}`, `extra-${r}`, "checkbox", roll.extras.map((c, i) => ({ value: i, label: c.label }))));
    }
  });
  if (cast.saveDc !== null) form.appendChild(el("p", "cast-note", `${spell.details.save ?? "Target"} save, DC ${cast.saveDc}`));
  if (cast.weaponAttack) form.appendChild(el("p", "cast-note", "Roll the weapon attack itself separately."));
  if (cast.usesSlot && ways.every((w) => !w.target)) form.appendChild(el("p", "cast-note", "This character has no slots for it."));

  const problem = el("p", "cast-problem");
  problem.setAttribute("role", "alert");
  const buttons = el("div", "cast-buttons");
  form.append(problem, buttons);

  /** The options to roll for each part of the spell; `choice` is the clicked one, if that is what the buttons are. */
  const chosenRolls = (choice) => cast.levels[chosenWay()?.level ?? cast.baseLevel].rolls.map((roll, r) => ({
    kind: roll.kind,
    options: [
      roll.choices[r === optionRoll ? choice : (picked(`roll-${r}`)[0] ?? 0)],
      ...picked(`extra-${r}`).map((i) => roll.extras[i]),
    ],
  }));

  /** `part` is "cast" to only cast a lasting spell, "roll" to only roll for it, or "both". */
  const castNow = async (choice, mode, part = "both") => {
    if (state.casting) return;
    const way = chosenWay();
    const chosen = chosenRolls(choice);
    if (way?.target && part !== "roll") {
      if (state.unsaved.size > 0) {
        problem.textContent = "Still saving your last change. Try again in a moment.";
        return;
      }
      problem.textContent = "";
      for (const button of buttons.querySelectorAll("button")) button.disabled = true;
      try {
        await spendUse(member.id, way.target);
      } catch (err) {
        problem.textContent = err.message;
        drawButtons();
        return;
      }
    }
    const how = spellLevel === 0 ? "cantrip" : (way?.label ?? "at will");
    if (part === "cast") {
      logCast(spell, `cast, ${how}`, { attacks: 0, chosen: [], notes, mode });
      if (way) state.lastCast.set(castKey, way.label);
      // Stays open for a first attack or damage roll, at the level just cast.
      justCast = true;
      if (way) way.left -= 1;
      for (const input of form.querySelectorAll('[name="way"]')) {
        input.disabled = true;
        const note = input.checked && input.parentElement.querySelector("small");
        if (note) note.textContent = leftText(way);
      }
      if (onlyWay) onlyWay.textContent = wayText(way);
      drawButtons();
      focusUsual();
    } else {
      const { attacks } = cast.levels[way?.level ?? cast.baseLevel];
      logCast(spell, part === "roll" ? `no slot used${way ? `, ${SLOT_NAMES[way.level]} level` : ""}` : how, { attacks, chosen, notes, mode });
      closeRollMenu();
      if (part === "roll") return;
    }
    const current = state.members.find((m) => m.id === member.id);
    // Replaces any spell concentrated on before, since only one can be held.
    if (spell.concentration && current) change(current, { action: "concentrate", spell: spell.name });
  };

  // Redrawn when a choice above changes, since those decide the dice.
  function drawButtons() {
    const way = chosenWay();
    const canCast = way ? way.left > 0 : !cast.usesSlot;
    // A lasting spell's rolls are always free.
    const part = cast.lasts ? "roll" : "both";
    const diceText = (choice) => chosenRolls(choice).flatMap((roll) => roll.options.map(optionText)).join(", ");
    const button = (label, note, choice, mode, does = part) => {
      const node = el("button", "cast-go");
      node.type = "button";
      node.disabled = does === "roll" ? false : !canCast || justCast;
      node.appendChild(el("span", "", label));
      if (note) node.appendChild(el("small", "", note));
      node.addEventListener("click", () => castNow(choice, mode, does));
      return node;
    };
    const castFirst = [];
    if (cast.lasts) {
      const node = button(justCast ? "Cast ✓" : "Cast", way?.target ? (justCast ? "slot used" : "uses the slot") : "", 0, null, "cast");
      if (way?.target?.kind === "feature") node.lastChild.textContent = justCast ? "free use spent" : "spends the free use";
      node.classList.add("cast-only");
      castFirst.push(node, el("p", "cast-hint", isAttack ? "Attack, no slot used" : "Roll damage, no slot used"));
    }
    if (isAttack) {
      const damage = diceText(0);
      // [Attack] [▲] [▼]: a plain attack, then the marks used on skills for the other two.
      const attackRow = el("div", "attack-row");
      for (const [mode, name] of ROLL_MODES) {
        const [symbol] = ROLL_MARKS[mode] ?? [];
        const node = button(symbol ?? "Attack", "", 0, mode);
        const automatic = mode === usual && usual !== "normal";
        if (symbol) {
          node.classList.add("cast-mode", mode);
          node.setAttribute("aria-label", `Attack with ${mode}`);
          node.title = automatic ? `${name}, which applies right now` : name;
        }
        node.classList.toggle("automatic", automatic);
        attackRow.appendChild(node);
      }
      buttons.replaceChildren(
        ...castFirst,
        el("p", "", `${signed(cast.attack)} to hit${damage ? `, ${damage}` : ""}`),
        attackRow,
      );
    } else if (optionRoll >= 0) {
      const { choices } = cast.levels[way?.level ?? cast.baseLevel].rolls[optionRoll];
      buttons.replaceChildren(...(cast.lasts ? castFirst : [el("p", "cast-hint", "Click to cast")]), ...choices.map((c, i) => button(c.label, optionText(c), i, null)));
    } else {
      buttons.replaceChildren(...castFirst, button(cast.lasts ? "Damage" : "Cast", diceText(0), 0, null));
    }
  }
  drawButtons();
  form.addEventListener("change", drawButtons);
  form.addEventListener("submit", (e) => e.preventDefault());

  showMenu(event, `Cast ${spell.name}`, [form], "dialog");
  els.rollMenu.onkeydown = (e) => {
    if (e.key !== "Escape") return;
    closeRollMenu();
    opener?.focus?.({ preventScroll: true });
  };
  // Enter casts the usual way, so an automatic advantage or disadvantage gets the focus.
  // A lasting spell starts on Cast until it has been cast.
  const castOnly = buttons.querySelector(".cast-only:enabled");
  if (castOnly && lastWay < 0) castOnly.focus({ preventScroll: true });
  else focusUsual();

  function focusUsual() {
    const goButtons = [...buttons.querySelectorAll(".cast-go:enabled:not(.cast-only)")];
    goButtons[isAttack ? ROLL_MODES.findIndex(([mode]) => mode === usual) : 0]?.focus({ preventScroll: true });
  }
}

/** Spends a slot or free use on the D&D Beyond sheet, then shows the new count. */
async function spendUse(memberId, target) {
  state.casting = true;
  state.changes++;
  try {
    const { used } = await api(`/api/campaigns/${state.campaignId}/members/${memberId}/spend`, {
      method: "POST",
      body: JSON.stringify({ target }),
    });
    const levels = state.members.find((m) => m.id === memberId)?.spells ?? [];
    const level = levels.find((l) => l.level === target.level);
    const count = target.kind === "feature"
      ? levels.flatMap((l) => l.spells).find((s) => s.cast.uses?.id === target.id)?.cast.uses
      : target.kind === "pact" ? level?.pactSlots : level?.slots;
    if (count) count.used = used;
  } finally {
    state.changes++;
    state.casting = false;
    render();
  }
}

/** Opens the right-click menu for hit points: a number, then buttons that apply it right away. */
function openHpMenu(event, member) {
  event.preventDefault();
  if (state.casting) return;
  hideTooltip();
  closePicker();
  const opener = document.activeElement;
  const form = el("form", "cast-form");
  const amount = el("input", "hp-amount");
  Object.assign(amount, { type: "number", min: 0, max: 9999, step: 1, inputMode: "numeric", placeholder: "0" });
  amount.setAttribute("aria-label", "Hit points");
  const problem = el("p", "cast-problem");
  problem.setAttribute("role", "alert");

  const apply = async (kind) => {
    if (state.casting) return;
    const value = amount.valueAsNumber;
    if (!Number.isInteger(value) || value < (kind === "temp" ? 0 : 1) || value > 9999) {
      problem.textContent = "Enter a whole number first.";
      amount.focus();
      return;
    }
    if (state.unsaved.size > 0) {
      problem.textContent = "Still saving your last change. Try again in a moment.";
      return;
    }
    problem.textContent = "";
    for (const button of buttons) button.disabled = true;
    try {
      await changeHp(member.id, { kind, amount: value });
      closeRollMenu();
    } catch (err) {
      problem.textContent = err.message;
      for (const button of buttons) button.disabled = false;
    }
  };
  const buttons = [["damage", "Damage"], ["heal", "Heal"], ["temp", "Set Temp"]].map(([kind, name]) => {
    const button = el("button", `cast-go hp-${kind}`, name);
    button.type = "button";
    button.addEventListener("click", () => apply(kind));
    return button;
  });
  const row = el("div", "hp-buttons");
  row.append(...buttons);
  form.append(amount, problem, row);
  // Enter could mean any of the three, so it only moves on to the buttons.
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    buttons[0].focus();
  });

  showMenu(event, "Hit Points", [form], "dialog");
  els.rollMenu.onkeydown = (e) => {
    if (e.key !== "Escape") return;
    closeRollMenu();
    opener?.focus?.({ preventScroll: true });
  };
  amount.focus({ preventScroll: true });
}

/** Saves a hit point change on the D&D Beyond sheet, then shows the new numbers. */
async function changeHp(memberId, hpChange) {
  state.casting = true;
  state.changes++;
  try {
    const result = await api(`/api/campaigns/${state.campaignId}/members/${memberId}/hp`, {
      method: "POST",
      body: JSON.stringify(hpChange),
    });
    const member = state.members.find((m) => m.id === memberId);
    if (member) Object.assign(member, result);
  } finally {
    state.changes++;
    state.casting = false;
    render();
  }
}

/** Rolls everything a casting needs and logs it as one entry. A natural 20 doubles that attack's dice. */
function logCast(spell, how, { attacks, chosen, notes, mode }) {
  const { attack, saveDc } = spell.cast;
  const entry = el("article", "cast-entry");
  const head = el("div", "roll-head");
  head.append(el("span", "roll-label", spell.name), el("span", "roll-note", how));
  if (saveDc !== null) head.appendChild(el("span", "roll-note", `${spell.details.save ?? "target"} save, DC ${saveDc}`));
  entry.appendChild(head);

  for (let i = 1; i <= attacks; i++) {
    const number = attacks > 1 ? ` ${i}` : "";
    let critical = false;
    if (attack !== null) {
      const { entry: attackEntry, result } = rollEntry(`Attack${number}`, { 20: 1 }, attack, notes, mode);
      critical = result.natural === 20;
      entry.appendChild(attackEntry);
    }
    for (const { kind, options } of chosen) {
      for (const option of options) {
        for (const result of rollOption(option, { critical: critical && kind === "damage" })) {
          const name = kind === "damage" ? `${result.type} damage` : ROLL_KINDS[kind];
          const remarks = [option.label !== "Normal" && option.label !== result.type && option.label, critical && kind === "damage" && "critical, dice doubled"];
          entry.appendChild(resultEntry(`${name}${number}`, result, remarks.filter(Boolean)));
        }
      }
    }
  }
  if (attack !== null && attacks > 0) dice.mode = "normal";
  addToLog(entry);
}

function setupDice() {
  els.diceOpen.prepend(svgIcon("dice-twenty-faces-twenty"));
  els.diceOpen.addEventListener("click", () => showDice(true));
  els.diceClose.addEventListener("click", () => showDice(false));
  els.diceClearLog.addEventListener("click", () => els.diceLog.replaceChildren());
  for (const [mode, name] of ROLL_MODES) {
    const btn = el("button", "", name);
    btn.type = "button";
    btn.dataset.mode = mode;
    btn.title = mode === "normal" ? "" : `Your next single d20 roll has ${mode}`;
    btn.addEventListener("click", () => {
      dice.mode = mode;
      renderDice();
    });
    els.diceModes.appendChild(btn);
  }
  for (const sides of DICE) {
    const btn = el("button", "die", `d${sides}`);
    btn.type = "button";
    btn.dataset.sides = sides;
    btn.title = "Click to add one, right-click to take one away";
    btn.appendChild(el("span", "die-count"));
    btn.addEventListener("click", () => addDie(sides, 1));
    btn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      addDie(sides, -1);
    });
    els.diceTray.appendChild(btn);
  }
  els.diceModifier.addEventListener("input", renderDice);
  els.diceReset.addEventListener("click", resetPool);
  const rollThePool = (forced) => {
    const modifier = diceModifier();
    rollAndLog(formula(dice.pool, modifier), dice.pool, modifier, [], forced);
    dice.rolled = true;
  };
  els.diceRoll.addEventListener("click", () => rollThePool());
  els.diceRoll.addEventListener("contextmenu", (e) => {
    // Advantage only means something for a single d20.
    if (dice.pool[20] === 1) openRollMenu(e, formula(dice.pool, diceModifier()), "normal", rollThePool);
  });
  renderDice();
}

// ---------------------------------------------------------------------------
// Loading

async function loadParty(refresh) {
  if (!state.campaignId || state.loading) return;
  state.loading = true;
  els.refresh.classList.add("spinning");
  const changes = state.changes;
  try {
    const data = await api(`/api/campaigns/${state.campaignId}/party${refresh ? "?refresh=1" : ""}`);
    // A use changed meanwhile, so this copy of the sheet may be out of date.
    if (state.members.length > 0) {
      if (state.unsaved.size > 0) state.reloadWhenSaved = true;
      if (state.unsaved.size > 0 || changes !== state.changes) return;
    }
    state.members = data.members;
    state.featuredId = data.featuredId;
    showMessage("");
    els.updated.textContent = `Updated ${new Date(data.refreshedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  } catch (err) {
    showMessage(err.message);
  } finally {
    state.loading = false;
    els.refresh.classList.remove("spinning");
    render();
  }
}

function selectCampaign(id) {
  state.campaignId = id;
  state.members = [];
  state.infoKey = null;
  const opt = [...els.select.options].find((o) => Number(o.value) === id);
  els.title.textContent = opt ? opt.textContent : "The Party";
  document.title = opt ? `${opt.textContent} · The Party` : "The Party";
  location.hash = `campaign=${id}`;
  render();
  loadParty(false);
}

async function init() {
  try {
    state.catalog = await api("/api/catalog");
    for (const def of [...state.catalog.lamps, ...state.catalog.effects, ...state.catalog.conditions]) {
      state.byId.set(def.id, def);
    }
    if (state.catalog.demo) document.body.classList.add("demo");

    const { campaigns, lastCampaignId } = await api("/api/campaigns");
    if (campaigns.length === 0) {
      showMessage("No campaigns found on your D&D Beyond account.");
      return;
    }
    els.select.replaceChildren(
      ...campaigns.map((c) => {
        const o = el("option", "", c.name);
        o.value = c.id;
        return o;
      }),
    );
    const fromHash = Number(new URLSearchParams(location.hash.slice(1)).get("campaign"));
    const pick = [fromHash, lastCampaignId, campaigns[0].id].find((id) => campaigns.some((c) => c.id === id));
    els.select.value = String(pick);
    selectCampaign(pick);
  } catch (err) {
    showMessage(err.message);
  }
}

els.select.addEventListener("change", () => selectCampaign(Number(els.select.value)));
els.refresh.addEventListener("click", () => loadParty(true));
setInterval(() => {
  if (!document.hidden && els.picker.hidden) loadParty(true);
}, AUTO_REFRESH_MS);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) loadParty(true);
});

setupDice();
init();
