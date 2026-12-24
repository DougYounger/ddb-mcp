import { ICONS } from "/icons.js";

const AUTO_REFRESH_MS = 60_000;

const els = {
  title: document.getElementById("campaign-title"),
  select: document.getElementById("campaign-select"),
  hiddenSelect: document.getElementById("hidden-select"),
  featured: document.getElementById("featured"),
  refresh: document.getElementById("refresh"),
  clearAll: document.getElementById("clear-all"),
  updated: document.getElementById("updated"),
  message: document.getElementById("message"),
  party: document.getElementById("party"),
  tooltip: document.getElementById("tooltip"),
  picker: document.getElementById("picker"),
  pickerSearch: document.getElementById("picker-search"),
  pickerList: document.getElementById("picker-list"),
};

const state = {
  catalog: null,
  byId: new Map(),
  campaignId: null,
  members: [],
  featuredId: null,
  pickerFor: null,
  loading: false,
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
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 512 512");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name] || "");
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

function makeLamps(member) {
  const lamps = el("div", "lamps");
  for (const lamp of state.catalog.lamps) {
    const on = Boolean(member.effects.lamps[lamp.id]);
    lamps.appendChild(iconButton(lamp, {
      lit: on,
      onClick: () => change(member, { action: "toggle-lamp", lamp: lamp.id }),
    }));
  }
  return lamps;
}

function makeEffects(member) {
  const effects = el("div", "effects");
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
 * reloads. Sections start closed unless `open` is true.
 */
function collapsible(id, title, content, { open = false } = {}) {
  const key = `party.section.${id}`;
  const saved = localStorage.getItem(key);
  const section = el("details", "section");
  section.open = saved === null ? open : saved === "open";
  section.addEventListener("toggle", () => {
    localStorage.setItem(key, section.open ? "open" : "closed");
  });
  section.appendChild(el("summary", "section-title", title));
  const body = el("div", "section-body");
  body.appendChild(content);
  section.appendChild(body);
  return section;
}

function signed(n) {
  return n >= 0 ? `+${n}` : `−${Math.abs(n)}`;
}

const PROF_LABEL = { expertise: "Expertise", proficient: "Proficient", half: "Half proficiency", none: "" };

/** A row of small value-and-label badges. */
function makeChips(entries) {
  const chips = el("div", "chips");
  for (const [label, value] of entries) {
    const chip = el("div", "chip");
    chip.appendChild(el("span", "chip-value", value));
    chip.appendChild(el("span", "chip-label", label));
    chips.appendChild(chip);
  }
  return chips;
}

const LEVEL_NAMES = ["Cantrips", "1st Level", "2nd Level", "3rd Level", "4th Level", "5th Level", "6th Level", "7th Level", "8th Level", "9th Level"];

/** Slot pips and a count. Filled pips are available, hollow ones are used. */
function makeSlots({ total, used }, label) {
  const left = total - used;
  const slots = el("div", "slots");
  slots.appendChild(el("span", "slot-label", label));
  const pips = el("span", "pips");
  pips.setAttribute("aria-hidden", "true");
  for (let i = 0; i < total; i++) pips.appendChild(el("span", i < left ? "pip" : "pip used"));
  slots.appendChild(pips);
  slots.appendChild(el("span", "slot-count", `${left} available, ${used} used`));
  return slots;
}

function makeSpells(member) {
  const list = el("div", "spells");
  for (const { level, slots, pactSlots, spells } of member.spells) {
    const group = el("div", "spell-level");
    const head = el("div", "spell-level-head");
    head.appendChild(el("h3", "spell-level-name", LEVEL_NAMES[level]));
    if (slots) head.appendChild(makeSlots(slots, "Slots"));
    if (pactSlots) head.appendChild(makeSlots(pactSlots, "Pact slots"));
    group.appendChild(head);

    const names = el("div", "spell-names");
    for (const spell of spells) {
      const item = el("span", `spell${spell.alwaysPrepared ? " always" : ""}`, spell.name);
      const notes = [];
      if (spell.alwaysPrepared) notes.push("Always prepared");
      if (spell.concentration) {
        item.appendChild(el("abbr", "spell-tag", "C"));
        notes.push("Concentration");
      }
      if (spell.ritual) {
        item.appendChild(el("abbr", "spell-tag", "R"));
        notes.push("Ritual");
      }
      if (notes.length) item.title = notes.join(", ");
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

function renderFeatured(member) {
  const panel = el("article", "featured card");
  panel.dataset.hp = member.hpState;
  panel.dataset.id = member.id;

  const actions = el("div", "card-actions");
  actions.appendChild(actionButton("Back to column", `Put ${member.name} back in the column`, () => setFeatured(null)));
  panel.appendChild(actions);
  panel.appendChild(makePlate(member));

  const top = el("div", "featured-top");
  top.appendChild(makePortrait(member));
  top.appendChild(makeLamps(member));
  top.appendChild(makeEffects(member));
  panel.appendChild(top);

  const stats = member.stats;
  if (!stats) return panel;

  panel.appendChild(makeChips([
    ["AC", String(stats.ac)],
    ["Proficiency Bonus", signed(stats.proficiencyBonus)],
    ["Initiative", signed(stats.initiative)],
    ...stats.speeds.map((s) => [s.kind === "walk" ? "Speed" : `${s.kind[0].toUpperCase()}${s.kind.slice(1)} Speed`, `${s.feet} ft`]),
  ]));
  for (const s of stats.spellcasting) {
    // Name the class only when there is more than one to tell apart.
    const prefix = stats.spellcasting.length > 1 ? `${s.className} ` : "";
    panel.appendChild(makeChips([
      [`${prefix}Spell Modifier`, signed(s.mod)],
      [`${prefix}Spell Attack`, signed(s.attack)],
      [`${prefix}Spell Save DC`, String(s.saveDc)],
    ]));
  }

  const abilities = el("div", "abilities");
  for (const a of stats.abilities) {
    const box = el("div", "ability");
    box.title = a.name;
    box.appendChild(el("div", "ability-abbr", a.abbr));
    box.appendChild(el("div", "ability-mod", signed(a.mod)));
    box.appendChild(el("div", "ability-score", String(a.score)));
    const save = el("div", `ability-save${a.saveProficient ? " prof" : ""}`);
    save.appendChild(el("span", "dot"));
    save.appendChild(el("span", "", `Save ${signed(a.save)}`));
    box.appendChild(save);
    abilities.appendChild(box);
  }
  // Under the lamps and effects, filling the lower half of the portrait's height.
  top.appendChild(abilities);

  const skills = el("div", "skills");
  for (const s of stats.skills) {
    const row = el("div", `skill ${s.proficiency}`);
    if (PROF_LABEL[s.proficiency]) row.title = PROF_LABEL[s.proficiency];
    row.appendChild(el("span", "dot"));
    row.appendChild(el("span", "skill-bonus", signed(s.bonus)));
    row.appendChild(el("span", "skill-name", s.name));
    row.appendChild(el("span", "skill-ability", s.ability));
    skills.appendChild(row);
  }
  panel.appendChild(collapsible("skills", "Skills", skills));

  if (member.spells?.length) {
    panel.appendChild(collapsible("spells", "Spells", makeSpells(member)));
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
  els.featured.replaceChildren(
    featured ? renderFeatured(featured) : el("p", "featured-empty", "Hover over a card and click Feature to show that character here."),
  );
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

document.addEventListener("mouseover", (e) => {
  const target = e.target.closest?.("[data-tip]");
  if (!target) return hideTooltip();
  const def = state.byId.get(target.dataset.tip);
  if (!def) return hideTooltip();
  els.tooltip.replaceChildren(
    el("strong", "", target.getAttribute("aria-label") || def.name),
    el("span", "", def.blurb),
  );
  if (target.dataset.tipExtra) els.tooltip.appendChild(el("em", "", target.dataset.tipExtra));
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
// Loading

async function loadParty(refresh) {
  if (!state.campaignId || state.loading) return;
  state.loading = true;
  els.refresh.classList.add("spinning");
  try {
    const data = await api(`/api/campaigns/${state.campaignId}/party${refresh ? "?refresh=1" : ""}`);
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

init();
