# ddb-mcp

A TypeScript [MCP](https://modelcontextprotocol.io/) server for D&D Beyond. It gives MCP-compatible clients access to your D&D Beyond characters, campaigns, and reference lookups.

> **Disclaimer:** This project uses unofficial, reverse-engineered D&D Beyond endpoints. It is not affiliated with, endorsed by, or supported by D&D Beyond or Wizards of the Coast. Endpoints may change without notice. Using it may violate D&D Beyond's terms of service.

## Attribution

This project is based on [dndbeyond-mcp](https://github.com/AlexWorland/dndbeyond-mcp) by [Alex Worland](https://github.com/AlexWorland). The original README stated that work was MIT-licensed.

This repository continues that MCP server. It does **not** include personal vault-export or third-party stat-block backfill scripts from the original tree. Write tools are opt-in so an agent cannot mutate or delete characters unless you enable that mode.

## Features

- **Character reads** — Character sheets by ID or name
- **Campaign access** — List campaigns and party rosters
- **Reference lookups** — Spells, monsters, items, feats, conditions, classes, races, backgrounds
- **Optional session writes** — HP, spell slots, rests, conditions, currency (off by default)
- **Optional builder tools** — Create/update/delete characters (off by default; delete requires confirmation)
- **Browser-based auth** — Playwright login flow; run it yourself, not through the agent

## Prerequisites

- **Node.js 20+** and npm
- **git**
- **Google Chrome** — the login flow launches real Chrome (not Playwright's bundled Chromium), so it needs to already be installed:
  - Debian/Ubuntu: download the `.deb` from [google.com/chrome](https://www.google.com/chrome/) or add Google's apt repo
  - Fedora: `sudo dnf install google-chrome-stable` (after enabling Google's repo, or via the RPM from their site)
  - macOS: `brew install --cask google-chrome`
  - Windows: `winget install Google.Chrome`

If you're being walked through this by an AI coding agent, see [CLAUDE.md](CLAUDE.md) — it has the exact command sequence for a fresh setup.

## Installation

```bash
npx ddb-mcp
```

Or install globally:

```bash
npm install -g ddb-mcp
```

From a local checkout:

```bash
git clone https://github.com/Doogan1/ddb-mcp.git
cd ddb-mcp
npm install
npx playwright install chromium
npm run build
```

## Setup

Authenticate with D&D Beyond from a terminal you control — this step is interactive and opens a real, visible browser window, so it can't be run through an agent's sandboxed shell or a headless server:

```bash
npx ddb-mcp setup
```

Log in normally in the browser window that opens. The session cookie is saved to `~/.dndbeyond-mcp/config.json`. Do not share that file — see [Securing your credentials](#securing-your-credentials) below.

Once connected to an MCP client, verify the session with the `check_auth` tool.

### Securing your credentials

`~/.dndbeyond-mcp/config.json` holds your D&D Beyond session cookie — anyone with read access to it has access to your D&D Beyond account. The directory isn't created with restrictive permissions by default, so lock it down after your first `npm run setup`:

```bash
chmod 700 ~/.dndbeyond-mcp
chmod 600 ~/.dndbeyond-mcp/config.json
```

## Tool access modes

Write tools are **not** registered unless you set `DDB_MCP_MODE`. Default is `read`.

| Mode | What the agent can do |
|------|------------------------|
| `read` (default) | Auth check, character/campaign reads, reference lookups |
| `session` | Everything in `read`, plus combat/session updates (HP, slots, rests, conditions, currency) |
| `builder` | Everything in `session`, plus character creation, builder edits, and delete |

`delete_character` also requires `confirm: true` and the exact character name.

## Claude Desktop / Cursor configuration

**macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
**Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Read-only (recommended default):

```json
{
  "mcpServers": {
    "dndbeyond": {
      "command": "npx",
      "args": ["-y", "ddb-mcp"],
      "env": {
        "DDB_MCP_MODE": "read"
      }
    }
  }
}
```

Session play (HP, spell slots, rests):

```json
{
  "mcpServers": {
    "dndbeyond": {
      "command": "npx",
      "args": ["-y", "ddb-mcp"],
      "env": {
        "DDB_MCP_MODE": "session"
      }
    }
  }
}
```

From a local build, point `command` at `node` and `args` at `build/src/index.js`.

Restart the client after changing the config.

## Claude Code configuration

From a local checkout, register the server with the [Claude Code CLI](https://code.claude.com/docs/en/mcp) instead of hand-editing a JSON file:

```bash
claude mcp add ddb-mcp -s user -e DDB_MCP_MODE=read -- node /absolute/path/to/ddb-mcp/build/src/index.js
```

- `-s user` registers it for every project, not just the current directory. Use `-s local` (the default) to scope it to one project instead.
- `-e DDB_MCP_MODE=session` (or `builder`) instead of `read` to enable write tools, same modes as above.
- The path after `--` must be absolute and point at your own local build — `node build/src/index.js` alone only works if Claude Code's working directory happens to be this repo.

Verify it's connected:

```bash
claude mcp list
claude mcp get ddb-mcp
```

If this repo's own `.mcp.json` still points at someone else's absolute path (e.g. from cloning a fork), either fix that path to your own, or remove/ignore it if you're using `-s user` registration instead — a stale project-scoped entry and a user-scoped entry pointing at different paths will conflict.

## Party display

A local web page for the table: pick a campaign and every character shows on its own card. It is meant to be shown to players on a monitor or laptop, so the party cards never show hit point numbers. Hit points and AC appear only for the featured character.

```bash
npm run build
npm run party            # uses the login from `npm run setup`
npm run party -- --demo  # made-up party, no login needed
npm run party -- --lan   # also reachable from a tablet or phone on the same Wi-Fi
```

Then open http://localhost:4747. The page only listens on this computer, unless you start it with `--lan`, and refreshes from D&D Beyond every minute (or use the ↻ button).

- **Layout:** cards stack in a column on the left. Each has the name across the top, then the portrait, a column of the three lamps, and an area for effects and conditions.
- **Portraits show how hurt each character is.** No text or numbers, only the picture: Full HP looks clean, a hit adds scratches, half or below (bloodied) adds blood, a quarter or below adds cracks and a pulsing red edge, and 0 HP turns the portrait grey and tilted.
- **Your own portraits per state (optional).** Put images in `~/.dndbeyond-mcp/party/portraits/<character id>/` named `healthy`, `hurt`, `bloodied`, `critical`, `down` or `default` (`.png`, `.jpg`, `.webp` or `.gif`). A matching image replaces the D&D Beyond portrait for that state, so you can use art with different expressions.
- **Dashboard lamps** on every party card switch on and off with a click: Concentrating, Easy target (attacks against them have advantage) and Hard to hit (attacks against them have disadvantage).
- **Effects:** hover a card and click **+** to add spells such as Bless or Protection from Evil and Good, other states such as Raging, or conditions. Click an icon to remove it, and hover any icon for a reminder of what it does. Conditions and Inspiration set on the D&D Beyond sheet show up on their own, marked with a gold dot. Clicking one removes it from the D&D Beyond sheet too, if your account is allowed to edit that character.
- **Featured character:** hover a card and click **Feature** to move that character into the big panel on the right. It shows the class, level and race in the top right, a larger portrait, the effects with the Concentrating lamp (the brain) in front of them, and the character's ability scores, saves, skills, hit points, AC, initiative and movement speed. The proficiency bonus sits on the **Skills** bar, and the spell modifier, spell attack and save DC on the **Spells** bar. The **Skills**, **Spells** and **Features & Traits** sections fold away. Spells lists cantrips and prepared spells by level (always-prepared ones in gold) with icons on the corner for bonus action (burst with an hourglass), reaction (shield), concentration (brain) and ritual (spell book), with slots available and used. Features & Traits lists class features, racial traits, feats and the background feature, with uses left and which rest restores them. Click a filled dot to spend a spell slot or use, or a hollow one to restore it; this changes the D&D Beyond sheet too. Uses above 10 show only as a number. Hover a spell for its casting time, range, components, duration and save or attack. Click a spell, feature or number to open its details on the right; for spells that includes the full description. Click the D&D ampersand beside the name to open the character sheet on D&D Beyond. Hover the card and click the arrow on its left edge to return it to the column.
- **Dice:** click a skill, ability or save on the featured character to roll a d20 with its bonus added; hover it to see what the bonus is made of. The **Dice** button in the lower right corner opens a window for any mix of d4 to d100 plus a modifier, and shows every roll and total. Click a die to add one and right-click to take one away. A green ▲ or red ▼ marks rolls that have advantage or disadvantage from the sheet's features, equipped items and armor, or from conditions and effects shown on the character; clicking rolls them that way, and the two cancel out. Ones that only apply in some situations are listed on hover but not applied. Exhaustion follows the 2014 rules, and armor proficiency isn't checked. Right-click a skill, ability or save (or the Roll button with a single d20) to choose Normal, Advantage or Disadvantage for that roll, whatever is marked. The Advantage and Disadvantage buttons apply to the next single d20 roll only. Rolls happen on this page and aren't sent to D&D Beyond.
- **Hit points:** the featured character's bar shows current, maximum and temporary hit points. Right-click it, type a number and click **Damage**, **Heal** or **Set Temp**. Damage uses temporary hit points first. The change is saved on the D&D Beyond sheet, counting from what the sheet says at that moment.
- **Casting:** right-click a spell on the featured character and click a button to cast it right away: **Attack**, ▲ (advantage) or ▼ (disadvantage) for a spell attack, with the one that applies right now outlined, its dice when there is a choice, otherwise just **Cast**. When several slot levels fit, pick one above the buttons; the lowest one left is already picked. It spends the slot or free use on the D&D Beyond sheet first, then rolls the spell attack, damage and healing for that level in the dice window. If nothing is left or D&D Beyond refuses, nothing is rolled. The dice are a choice when they depend on something: a hurt target for Toll the Dead, a damage type for Chromatic Orb, a target at 0 hit points with Circle of Mortality. A natural 20 doubles the damage dice. Casting a concentration spell also lights the Concentrating lamp and highlights the spell; clicking the lamp off, or casting another concentration spell, ends the highlight. Spells that last and deal damage later, such as Spiritual Weapon or Spirit Guardians, have a separate **Cast** button that only spends the slot; their attack and damage buttons then roll without using one, at the level picked above. Weapon attacks, such as for Booming Blade, are rolled separately, and Bless or Bane dice aren't added.
- **Hide a character** (an absent player, a retired PC): hover the card and click **Hide**. Hidden characters are listed in the **Hidden** menu in the header; pick one there to bring it back. Hidden characters' sheets aren't fetched.
- Lamps, effects and hidden characters are saved in `~/.dndbeyond-mcp/party/state.json`. **Clear effects** in the header (click twice) wipes the lamps and effects for the campaign; hidden characters stay hidden.
- Players' sheets must be readable by your account. A sheet that isn't shows a note on its card.

### On a tablet or phone

1. On the computer, run `npm run party -- --lan`. If Windows asks about the firewall, allow Node.js on **private** networks.
2. On the tablet, on the same Wi-Fi, open the address it prints, such as `http://192.168.1.20:4747/?code=...`. The tablet remembers the code, so next time `http://192.168.1.20:4747` is enough. In Chrome, **⋮ > Add to Home screen** makes an icon for it.

The computer has to stay on with the display running. On a touch screen, press and hold does what a right-click does. Anyone with the code can change hit points, spell slots and uses on your D&D Beyond sheets, so share it only with people you trust with that, and use it only on your own Wi-Fi: the connection isn't encrypted. To change the code, delete `~/.dndbeyond-mcp/party/access-code.txt` and restart.

#### Away from home

Use [Tailscale](https://tailscale.com), a private network between your own devices that is free for personal use. Install it on the computer and the tablet and sign in to the same account on both. Then `npm run party -- --lan` also prints a `100.x.x.x` address that works from anywhere, over an encrypted connection.

Don't forward a port on your router to this page. It would put a page that can edit your sheets on the open internet, without encryption.

Icons are from [game-icons.net](https://game-icons.net) by Lorc, Delapouite, Felbrigg, Zeromancer, Skoll and sbed, under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). The D&D ampersand is from [Simple Icons](https://simpleicons.org) and is a trademark of Wizards of the Coast.

## Tools

### Always available (`read`)

- `check_auth` — Verify the saved session
- `get_character` / `list_characters` / `get_definition`
- `list_campaigns` / `get_campaign_characters`
- `list_library` / `read_book` — list the sourcebooks in your library and read owned chapters or sections as markdown, paged with `offset`/`max_chars`
- `search_book` — find a word or phrase in one owned book; returns snippets with chapter/section ids for `read_book`
- `search_spells` / `get_spell`
- `search_monsters` / `get_monster`
- `search_items` / `get_item`
- `search_feats` / `get_condition` / `search_classes`
- `search_races` / `search_backgrounds` / `search_class_features` / `search_racial_traits`

Login is a CLI command (`npm run setup`), not an agent tool.

### Session mode

- `update_hp` / `set_inspiration` / `add_condition` / `remove_condition`
- `update_spell_slots` / `update_pact_magic` / `cast_spell`
- `update_death_saves` / `update_currency` / `use_ability`
- `long_rest` / `short_rest`

### Builder mode

- `create_character` / `delete_character`
- Class, species, background, ability scores, inventory, description, and choice tools

## Resources

| URI | Description |
|-----|-------------|
| `dndbeyond://characters` | Your character list |
| `dndbeyond://character/{id}` | Character sheet |
| `dndbeyond://character/{id}/spells` | Spell list |
| `dndbeyond://character/{id}/inventory` | Inventory |
| `dndbeyond://campaigns` | Your campaigns |
| `dndbeyond://campaign/{id}/party` | Party roster |

## Prompts

| Prompt | Purpose |
|--------|---------|
| `character-summary` | Full character rundown |
| `session-prep` | DM session preparation |
| `encounter-builder` | Balanced encounter design |
| `spell-advisor` | Spell recommendations |
| `level-up-guide` | Level-up walkthrough |
| `rules-lookup` | Rules clarification |

## Security

This server stores your D&D Beyond session cookie locally at `~/.dndbeyond-mcp/config.json`. That cookie provides access to your D&D Beyond account. Never share it. The server only communicates with `dndbeyond.com` domains.

D&D Beyond may restrict unofficial clients. Prefer `read` mode. Do not bulk-export catalogs you do not own. Monster lookups honor D&D Beyond `accessType` flags; unowned stat blocks stay stubbed.

## Troubleshooting

**`sudo: a terminal is required to read the password`** — if an AI agent is helping you install prerequisites, it can't supply your `sudo` password interactively. Run the install command yourself in your own terminal, then let the agent continue.

**Playwright complains it can't find a browser** — the bundled Chromium download is separate from `npm install`. Run:

```bash
npx playwright install chromium
```

**The login browser window won't open, or `npm run setup` hangs** — the login flow launches a real, visible browser window (`headless: false`), so it needs an actual display. It won't work over a plain SSH session without X forwarding, inside most containers, or through an agent's sandboxed shell. Run it directly in a terminal on a machine with a screen.

**`npm run setup` fails immediately with a browser launch error** — confirm real Google Chrome is installed (`google-chrome --version` or `google-chrome-stable --version`), not just Playwright's Chromium; see [Prerequisites](#prerequisites).

**Claude Code shows the server as disconnected, or tools from a stale path** — check for a conflict between this repo's own `.mcp.json` (project scope) and a `-s user` registration; see the note at the end of [Claude Code configuration](#claude-code-configuration).

## License

MIT. See [LICENSE](LICENSE).
