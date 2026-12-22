/* Mock workspace: "Hollow Orbit", an indie studio making a space-tether game. All invented. */

export interface Store {
  workspaces: any[];
  pages: any[];
  blocks: any[];
  databases: any[];
  properties: any[];
  views: any[];
  records: any[];
  dashboards: Record<string, any>;
}

const WS = "ws_orbit";
const DB = "db_sprint";
const T = (d: number) => new Date(Date.now() + d * 86400000);
const iso = (d: number) => T(d).toISOString().slice(0, 10);
const stamp = (d: number) => T(d).toISOString();

type Run = string | { t: string; b?: boolean; i?: boolean; c?: boolean } | { mention: string };
const runs = (r: Run[] | string) =>
  (Array.isArray(r) ? r : [r]).map((x) => {
    if (typeof x === "string") return { type: "text", text: x };
    if ("mention" in x) return { type: "pageMention", attrs: { pageId: x.mention } };
    return {
      type: "text",
      text: x.t,
      ...(x.b || x.i || x.c
        ? {
            marks: [
              ...(x.b ? [{ type: "bold" }] : []),
              ...(x.i ? [{ type: "italic" }] : []),
              ...(x.c ? [{ type: "code" }] : []),
            ],
          }
        : {}),
    };
  });

const opt = (id: string, name: string, color: string, group?: string) => ({ id, name, color, ...(group ? { group } : {}) });

const STATUS = [
  opt("s_backlog", "Backlog", "gray", "todo"),
  opt("s_prog", "In progress", "blue", "doing"),
  opt("s_review", "In review", "violet", "doing"),
  opt("s_done", "Done", "green", "done"),
];
const PRIORITY = [
  opt("pr_high", "High", "red"),
  opt("pr_med", "Medium", "orange"),
  opt("pr_low", "Low", "gray"),
];
const AREA = [
  opt("a_eng", "Engine", "blue"),
  opt("a_feel", "Feel", "violet"),
  opt("a_world", "Worldgen", "green"),
  opt("a_art", "Art", "orange"),
  opt("a_vfx", "VFX", "red"),
  opt("a_design", "Design", "gray"),
  opt("a_narr", "Narrative", "violet"),
  opt("a_audio", "Audio", "blue"),
  opt("a_ui", "UI", "green"),
  opt("a_rel", "Release", "orange"),
];

const prop = (id: string, name: string, type: string, position: number, config: any = {}) => ({ id, databaseId: DB, name, type, config, position });

// [title, status, priority, areas, due offset (days), estimate, summary]
const TASKS: [string, string, string, string[], number, number, string][] = [
  ["Tether physics prototype", "s_prog", "pr_high", ["a_eng"], 2, 8, "Stabilize the 24-segment Verlet chain under high-angular-velocity slingshots without spring explosions."],
  ["Gravity-well camera easing", "s_review", "pr_med", ["a_eng", "a_feel"], 1, 3, "Smooth look-ahead damping when transitioning between zero-G drift and planetary gravity wells."],
  ["Procedural asteroid belts", "s_prog", "pr_high", ["a_world"], 4, 8, "Seeded belt generator with guaranteed safe tether-anchor corridors between derelict stations."],
  ["Signal flare VFX pass", "s_backlog", "pr_low", ["a_art", "a_vfx"], 12, 5, "Volumetric pulse and crisp silhouette bloom so distress flares stay readable against bright nebulas."],
  ["Docking minigame", "s_backlog", "pr_med", ["a_design"], 9, 5, "Low-speed magnetic latch sequence requiring gentle velocity matching instead of twitch reflexes."],
  ["Captain's log narration", "s_review", "pr_med", ["a_narr", "a_audio"], 3, 3, "VO processing chain (band-pass radio filter + subtle tape hiss) for logs 01 through 06."],
  ["Cockpit HUD readability", "s_prog", "pr_high", ["a_ui"], 5, 5, "Simplify peripheral tension and oxygen arcs so players never take their eyes off the anchor point."],
  ["Save-slot migration", "s_done", "pr_med", ["a_eng"], -6, 3, "Upgraded v0.6 sector snapshots cleanly to the v0.7 checkpoint format with rollback safety."],
  ["Warp jump soundtrack stems", "s_done", "pr_low", ["a_audio"], -4, 2, "Layered synth swells synchronized to tether release timing before entering transit corridors."],
  ["Fuel economy tuning", "s_backlog", "pr_high", ["a_design"], 7, 5, "Balance thruster reserve regeneration so swinging stays cheaper and faster than burning fuel."],
  ["Controller rumble curves", "s_review", "pr_low", ["a_feel"], 2, 2, "Taper low-frequency motor buzz with tether tension and sharp tick impulses on anchor snap."],
  ["Nebula skybox LODs", "s_backlog", "pr_med", ["a_art", "a_world"], 14, 5, "Pre-baked cubemap tiers keeping frame times under 8 ms on integrated laptop GPUs."],
  ["Colour-blind safe palette", "s_prog", "pr_high", ["a_ui"], 6, 3, "Pair distinct shapes with color for anchor states (locked, straining, decaying, severed)."],
  ["Playtest build 0.7", "s_done", "pr_high", ["a_rel"], -2, 2, "Tagged release candidate, verified clean install on Windows, uploaded patch notes."],
  ["Crash on station undock", "s_done", "pr_high", ["a_eng"], -3, 3, "Fixed null joint reference when players detach during the exact physics substep of dock release."],
  ["Tutorial pacing pass", "s_review", "pr_med", ["a_design", "a_narr"], 4, 3, "Removed modal text walls in Sector 01; teach reel, swing, and snap through spatial beacons."],
  ["Store capsule art", "s_backlog", "pr_med", ["a_art", "a_rel"], 16, 5, "Hero composition featuring the diver suspended between two backlit station rings."],
  ["Steam Deck verification", "s_backlog", "pr_high", ["a_rel"], 18, 8, "Check default glyph prompts, 1280×800 HUD legibility, and suspend/resume audio stability."],
];

const PG = {
  home: "pg_home",
  sprint: "pg_sprint",
  pulse: "pg_pulse",
  wiki: "pg_wiki",
  tether: "pg_tether",
  orbit: "pg_orbit",
  narr: "pg_narr",
  art: "pg_art",
  audio: "pg_audio",
  ui: "pg_ui",
  hazards: "pg_hazards",
  economy: "pg_economy",
  journal: "pg_journal",
  wk41: "pg_wk41",
  wk40: "pg_wk40",
  wk39: "pg_wk39",
  road: "pg_road",
  calendar: "pg_calendar",
};

export function seed(): Store {
  let n = 0;
  let bn = 0;

  const page = (id: string, title: string, o: Partial<any> = {}) => ({
    id, workspaceId: WS, parentPageId: null, title, icon: null, cover: null, position: n++,
    favorite: false, archived: false, locked: false, deletedAt: null, revision: 1,
    createdAt: stamp(-30), updatedAt: stamp(-1), childCount: 0, kind: "page", ...o,
  });

  const block = (pageId: string, type: string, data: any, parent: string | null = null, id?: string) => ({
    id: id ?? `b_${pageId}_${bn++}`, pageId, parentBlockId: parent, type, position: bn,
    dataJson: JSON.stringify(data), schemaVersion: 2, revision: 1, createdAt: stamp(-20), updatedAt: stamp(-1),
  });

  const p = (pg: string, r: Run[] | string) => block(pg, "paragraph", { content: runs(r) });
  const h = (pg: string, lvl: 1 | 2 | 3, r: string) => block(pg, `heading_${lvl}`, { content: runs(r) });
  const bl = (pg: string, r: Run[] | string, parent: string | null = null) => block(pg, "bullet_list", { content: runs(r) }, parent);
  const td = (pg: string, r: string, checked = false) => block(pg, "todo", { content: runs(r), checked });

  const pages = [
    page(PG.home, "Studio Home", { icon: "icon:star", favorite: true, cover: "gradient:dusk", updatedAt: stamp(0) }),
    page(PG.sprint, "Sprint Board", { icon: "icon:table", kind: "database", favorite: true, updatedAt: stamp(0) }),
    page(PG.pulse, "Studio Pulse", { icon: "icon:chart", kind: "dashboard", favorite: true, updatedAt: stamp(-1) }),

    page(PG.wiki, "Game Design Wiki", { icon: "icon:layers", cover: "gradient:dusk", updatedAt: stamp(-1) }),
    page(PG.tether, "Tether physics", { parentPageId: PG.wiki, icon: "icon:link", updatedAt: stamp(-1) }),
    page(PG.orbit, "Orbital traversal", { parentPageId: PG.wiki, icon: "icon:timeline", updatedAt: stamp(-2) }),
    page(PG.hazards, "Station hazards & relics", { parentPageId: PG.wiki, icon: "icon:bolt", updatedAt: stamp(-2) }),
    page(PG.economy, "Fuel & salvage loop", { parentPageId: PG.wiki, icon: "icon:chart", updatedAt: stamp(-3) }),
    page(PG.narr, "Narrative bible", { parentPageId: PG.wiki, icon: "icon:note", updatedAt: stamp(-3) }),
    page(PG.art, "Art direction & lighting", { parentPageId: PG.wiki, icon: "icon:star", updatedAt: stamp(-4) }),
    page(PG.audio, "Audio & soundscapes", { parentPageId: PG.wiki, icon: "icon:feed", updatedAt: stamp(-4) }),
    page(PG.ui, "HUD & accessibility", { parentPageId: PG.wiki, icon: "icon:table", updatedAt: stamp(-2) }),

    page(PG.journal, "Dev journal", { icon: "icon:feed", updatedAt: stamp(-1) }),
    page(PG.wk41, "Week 41: the tether holds", { parentPageId: PG.journal, icon: "icon:bolt", updatedAt: stamp(-1) }),
    page(PG.wk40, "Week 40: greybox station rings", { parentPageId: PG.journal, icon: "icon:layers", updatedAt: stamp(-8) }),
    page(PG.wk39, "Week 39: first audio pass", { parentPageId: PG.journal, icon: "icon:note", updatedAt: stamp(-15) }),

    page(PG.road, "Roadmap 2027", { icon: "icon:calendar", updatedAt: stamp(-3) }),
    page(PG.calendar, "Studio Calendar", { icon: "icon:calendar", updatedAt: stamp(0) }),
  ];

  const properties = [
    prop("p_title", "Task", "title", 0),
    prop("p_status", "Status", "status", 1, { options: STATUS }),
    prop("p_priority", "Priority", "select", 2, { options: PRIORITY }),
    prop("p_area", "Area", "multi_select", 3, { options: AREA }),
    prop("p_due", "Due", "date", 4),
    prop("p_est", "Points", "number", 5),
    prop("p_id", "ID", "unique_id", 6, { prefix: "HO" }),
  ];

  const records = TASKS.map(([title, status, pri, areas, due, est], i) => ({
    id: `rec_${i + 1}`, pageId: `pg_rec_${i + 1}`, databaseId: DB, title, uniqueId: i + 101,
    createdAt: stamp(-20 + i), updatedAt: stamp(-i % 6),
    values: { p_status: status, p_priority: pri, p_area: areas, p_due: { start: iso(due) }, p_est: est },
  }));
  const recordPages = records.map((r) => page(r.pageId, r.title, { parentPageId: PG.sprint, kind: "record" }));

  const cols = properties.map((x) => ({ propertyId: x.id }));
  const views = [
    { id: "v_board", databaseId: DB, name: "Board", type: "board", config: { columns: cols.map((c) => ({ ...c, hidden: c.propertyId === "p_status" || c.propertyId === "p_est" || c.propertyId === "p_id" })), sorts: [], filter: null, group: { propertyId: "p_status" }, hideEmptyGroups: true } },
    { id: "v_table", databaseId: DB, name: "All tasks", type: "table", config: { columns: [{ propertyId: "p_id", width: 84 }, { propertyId: "p_title", width: 300 }, { propertyId: "p_status", width: 150 }, { propertyId: "p_priority", width: 120 }, { propertyId: "p_area", width: 220 }, { propertyId: "p_due", width: 140 }, { propertyId: "p_est", width: 90 }], sorts: [], filter: null } },
    { id: "v_list", databaseId: DB, name: "List", type: "list", config: { columns: cols, sorts: [{ propertyId: "p_due", direction: "asc" }], filter: null } },
    { id: "v_cal", databaseId: DB, name: "Calendar", type: "calendar", config: { columns: cols, sorts: [], filter: null, datePropertyId: "p_due" } },
    { id: "v_time", databaseId: DB, name: "Timeline", type: "timeline", config: { columns: cols, sorts: [], filter: null, datePropertyId: "p_due", zoom: "month" } },
    { id: "v_chart", databaseId: DB, name: "Chart", type: "chart", config: { columns: cols, sorts: [], filter: null, chart: { chartType: "bar", xPropertyId: "p_status", aggregation: "count", sort: "x" } } },
    { id: "v_canvas", databaseId: DB, name: "Canvas", type: "canvas", config: { columns: cols.map((c) => ({ ...c, hidden: c.propertyId !== "p_status" && c.propertyId !== "p_priority" })), sorts: [], filter: null } },
  ];

  const blocks: any[] = [];

  // Record body notes so clicking any Sprint Board task opens useful context.
  TASKS.forEach(([title, , , , , est, summary], i) => {
    const recPg = `pg_rec_${i + 1}`;
    blocks.push(
      p(recPg, summary),
      h(recPg, 3, "Acceptance criteria"),
      td(recPg, `Implement and verify ${title.toLowerCase()} in the current test sector`, i % 4 === 3),
      td(recPg, "Check frame timing and controller feel on default settings", i % 3 === 0),
      td(recPg, "Update relevant notes in the Game Design Wiki"),
      p(recPg, [{ t: `Estimate: `, b: true }, `${est} points · tracked in `, { mention: PG.sprint }, ` · #sprint #hollow-orbit`]),
    );
  });

  // Studio Calendar
  blocks.push(
    p(PG.calendar, "Make room for focused work, studio reviews and the next playtest."),
    block(PG.calendar, "calendar", {
      sources: [{ kind: "calendar", pageId: PG.calendar, label: "Studio sessions", color: "#6fb1e8" }],
      view: "dayGridMonth", height: 540, timezone: "Asia/Manila", weekStart: 1,
      weekends: true, isCollection: true, calendarId: PG.calendar,
      workStart: "09:00", workEnd: "18:00", autoColor: true, weekNumbers: false,
    }),
  );
  const SESSIONS: [string, number, string | null, string | number, string][] = [
    ["Tether focus session", 0, "09:00", "11:00", "Deep-work block on Verlet constraint damping and snap audio cues."],
    ["Camera review", 1, "14:00", "15:00", "Compare linear vs exponential gravity-well look-ahead curves across three test rings."],
    ["Playtest weekend", 3, null, 5, "Build 0.7 external playtest with 14 testers. Collect clips and crash dumps inside the Sprint Board."],
    ["Build 0.8 planning", 6, "10:00", "11:30", "Lock scope for Sector 02 hazards, fuel economy balancing, and colour-blind safe UI glyphs."],
    ["Audio listening session", 9, "15:00", "16:00", "Review warp jump stems and captain's log radio EQ on studio monitors and laptop speakers."],
  ];
  for (const [i, [title, day, time, through, note]] of SESSIONS.entries()) {
    const id = `pg_session_${i}`;
    const data = {
      calendarId: PG.calendar, allDay: time === null,
      start: time === null ? iso(Number(day)) : `${iso(Number(day))}T${time}:00+08:00`,
      end: time === null ? iso(Number(through)) : `${iso(Number(day))}T${through}:00+08:00`,
      timezone: "Asia/Manila", recurrence: null, exceptions: [], links: [],
      reminders: [], location: "Studio", completed: false, busy: true,
    };
    pages.push(page(id, String(title), { parentPageId: PG.calendar }));
    blocks.push(block(id, "calendar_event", data), p(id, note), p(id, ["Related: ", { mention: PG.sprint }, " · #session"]));
  }

  // Studio Home
  const H = PG.home;
  blocks.push(
    p(H, [{ t: "Hollow Orbit", b: true }, " is a small studio building a game about swinging between derelict stations on a single glowing tether. This page is the one we open every morning."]),
    block(H, "callout", { tone: "tip", content: runs("Build 0.7 shipped to playtesters on Friday. Feedback is landing in the Sprint Board.") }),
    block(H, "paragraph", { content: runs(["New here? Start with the ", { mention: PG.wiki }, " (", { mention: PG.tether }, "), then check the ", { mention: PG.sprint }, " and ", { mention: PG.road }, "."]) }),
    h(H, 2, "This week"),
    td(H, "Lock the tether physics constants", true),
    td(H, "Review camera easing with the gravity wells", true),
    td(H, "Ship the colour-blind safe palette"),
    td(H, "Record the second captain's log"),
    h(H, 2, "How we work"),
    bl(H, [{ t: "Local first. ", b: true }, "Everything lives in this workspace, on this machine."]),
    bl(H, [{ t: "One board. ", b: true }, "Every task is a record in the Sprint Board."]),
    bl(H, [{ t: "Short notes. ", b: true }, "If it needs more than a page, it is a design problem."]),
    block(H, "quote", { content: runs("Make the rope feel like a promise.") }),
    block(H, "code", { language: "typescript", text: "const tension = clamp(stretch / rest, 0, 1.4);\nrope.stiffness = lerp(0.35, 1.0, easeOutExpo(tension));" }),
    block(H, "divider", {}),
    p(H, "Press Ctrl P to search the workspace and jump anywhere. #studio #playtest"),
  );

  // Game Design Wiki (index page)
  const W = PG.wiki;
  blocks.push(
    p(W, [{ t: "Hollow Orbit — Design Reference. ", b: true }, "Every mechanic, visual rule, and narrative pillar lives here as a short, maintained page."]),
    block(W, "callout", { tone: "info", content: runs("Design pillar: Zero-G movement should feel effortless to start, terrifying to mistime, and deeply rewarding to master.") }),
    h(W, 2, "Core pillars"),
    bl(W, [{ t: "Momentum is sacred. ", b: true }, "Never clamp a player's slingshot speed harshly unless they voluntarily reel or brake."]),
    bl(W, [{ t: "One glowing tool. ", b: true }, "The tether is grapple, brake, compass, and stress indicator all at once."]),
    bl(W, [{ t: "Quiet salvage. ", b: true }, "Tension comes from decaying orbits and silence, not relentless combat."]),
    h(W, 2, "Wiki directory"),
    bl(W, [{ mention: PG.tether }, " — Verlet chain math, reel states, snap thresholds, and tuning constants."]),
    bl(W, [{ mention: PG.orbit }, " — Gravity wells, slingshot arcs, camera damping, and sector spacing."]),
    bl(W, [{ mention: PG.hazards }, " — Decaying rings, micrometeor drift, salvage beacons, and relic cores."]),
    bl(W, [{ mention: PG.economy }, " — Fuel reserve vs tether efficiency, upgrade pacing, and risk-reward loops."]),
    bl(W, [{ mention: PG.narr }, " — World tone, the derelict fleet, and Captain's log structure."]),
    bl(W, [{ mention: PG.art }, " — High-contrast silhouettes, backlit station rims, and colour palette rules."]),
    bl(W, [{ mention: PG.audio }, " — Rope harmonic tension, vacuum acoustics, and adaptive music stems."]),
    bl(W, [{ mention: PG.ui }, " — Diegetic cockpit gauges, colour-blind shapes, and Steam Deck legibility."]),
    block(W, "divider", {}),
    p(W, ["Active tasks are tracked in the ", { mention: PG.sprint }, ". See also ", { mention: PG.road }, ". #wiki #design"]),
  );

  // Tether physics
  const TP = PG.tether;
  blocks.push(
    p(TP, ["Core mechanical spec for Hollow Orbit's signature tool. Part of the ", { mention: PG.wiki }, "."]),
    h(TP, 2, "Constraints"),
    p(TP, "The tether is a chain of 24 Verlet segments with a distance constraint solved four times per physics substep (120 Hz fixed step)."),
    bl(TP, "Rest length scales smoothly with the player's reel-in / slack-out input"),
    bl(TP, "Stretch past 1.4× snaps the anchor and plays the metallic unhook cue"),
    bl(TP, "Tangent velocity is preserved 100% on release so slingshots feel generous"),
    block(TP, "equation", { latex: "F = k\\,(L - L_0) - c\\,\\dot{L}" }),
    h(TP, 2, "Tuning table"),
    block(TP, "code", { language: "json", text: "{\n  \"segments\": 24,\n  \"substeps\": 4,\n  \"restLengthMin\": 3.5,\n  \"restLengthMax\": 42.0,\n  \"snapStretchRatio\": 1.4,\n  \"anchorCooldownMs\": 180\n}" }),
    p(TP, ["Pairs directly with ", { mention: PG.orbit }, " and ", { mention: PG.audio }, " tension harmonics. #physics #tether"]),
  );

  // Orbital traversal
  const OR = PG.orbit;
  blocks.push(
    p(OR, ["How players read arcs, predict gravity wells, and chain station-to-station swings without a minimap."]),
    h(OR, 2, "Gravity wells"),
    bl(OR, "Every station ring emits a soft inverse-distance pull inside its outer capture halo"),
    bl(OR, "Trajectory preview draws the next 1.8 seconds only while the tether is latched"),
    bl(OR, "Exit vectors snap slightly toward nearby salvage beacons to keep flow joyful"),
    h(OR, 2, "Camera easing"),
    p(OR, "The camera leads along velocity during free drift, then shifts focus halfway toward the anchor point once latched so both the diver and the hazard ahead stay in frame."),
    block(OR, "callout", { tone: "tip", content: runs("Golden rule: if a player misses an anchor, they should always spot a recovery ring within 2 seconds.") }),
    p(OR, ["See ", { mention: PG.tether }, " for snap physics and ", { mention: PG.hazards }, " for ring decay. #traversal #camera"]),
  );

  // Station hazards & relics
  const HZ = PG.hazards;
  blocks.push(
    p(HZ, "Environmental threats that create urgency without feeling unfair."),
    h(HZ, 2, "Hazard catalogue"),
    bl(HZ, [{ t: "Loose bulkheads: ", b: true }, "Drift slowly across flight lines; can be used as temporary moving anchors."]),
    bl(HZ, [{ t: "Arcing conduits: ", b: true }, "Pulse on a readable 3-second audio-visual rhythm. Safe to tether between discharges."]),
    bl(HZ, [{ t: "Decaying anchors: ", b: true }, "Amber plates shed sparks and shear off after 2.5 seconds under full load."]),
    h(HZ, 2, "Relic cores"),
    p(HZ, "Optional high-risk canisters wedged inside rotating wrecks. Recovering a relic unlocks a new Captain's log fragment and a cosmetic tether filament."),
    p(HZ, ["Connected to ", { mention: PG.economy }, " and ", { mention: PG.narr }, ". #worldgen #design"]),
  );

  // Fuel & salvage loop
  const EC = PG.economy;
  blocks.push(
    p(EC, "Balancing thrusters so swinging always beats flying in a straight line."),
    h(EC, 2, "Core loop"),
    bl(EC, "Detach from refuge dock with 100% reserve suit fuel"),
    bl(EC, "Swing between stations for free; spend fuel only for emergency corrections"),
    bl(EC, "Salvage signal cores to charge warp gates and unlock deeper rings"),
    block(EC, "quote", { content: runs("Thrusters are a safety net, not a taxi.") }),
    p(EC, ["Tuning numbers are tracked alongside the ", { mention: PG.sprint }, " task Fuel economy tuning. #economy #design"]),
  );

  // Narrative bible
  const NR = PG.narr;
  blocks.push(
    p(NR, "Hollow Orbit is told in fragments: radio echoes, maintenance chalk marks, and six Captain's logs scattered across the ring."),
    h(NR, 2, "Tone guide"),
    bl(NR, [{ t: "Melancholic, never hopeless. ", b: true }, "These stations were cared for by people who left tidy notes."]),
    bl(NR, [{ t: "No exposition dumps. ", b: true }, "Logs stay under 45 seconds and play while you move."]),
    bl(NR, [{ t: "Environmental stories. ", b: true }, "Half-finished coffee mugs strapped to consoles tell more than paragraphs."]),
    h(NR, 2, "Sector arc"),
    bl(NR, "Sector 01 — The Quiet Mooring (tutorial & first tether)"),
    bl(NR, "Sector 02 — Glass Foundry (decaying anchors & rotating frames)"),
    bl(NR, "Sector 03 — Deep Drift (long silence between beacons)"),
    p(NR, ["Audio delivery spec lives in ", { mention: PG.audio }, ". #narrative #worldbuilding"]),
  );

  // Art direction & lighting
  const AR = PG.art;
  blocks.push(
    p(AR, "Visual clarity first: every interactive surface separates cleanly from deep space at a glance."),
    h(AR, 2, "Palette hierarchy"),
    bl(AR, [{ t: "Background: ", b: true }, "Deep slate-indigo nebulas with low saturation so silhouettes stay crisp."]),
    bl(AR, [{ t: "Structures: ", b: true }, "Matte ceramic whites, weathered gunmetal, and warm sunlit rim highlights."]),
    bl(AR, [{ t: "Interactive cues: ", b: true }, "Sapphire-cyan for safe anchors, amber for straining plates, coral-red for snap warnings."]),
    p(AR, ["Accessibility pairings are documented in ", { mention: PG.ui }, ". #art #lighting"]),
  );

  // Audio & soundscapes
  const AU = PG.audio;
  blocks.push(
    p(AU, "Sound carries physics feedback before the eyes catch up."),
    h(AU, 2, "Layers"),
    bl(AU, [{ t: "Suit interior: ", b: true }, "Muted breathing, soft servo clicks, and low-pass contact thuds transmitted through the hull."]),
    bl(AU, [{ t: "Tether harmonic: ", b: true }, "Pitch rises smoothly with tension (L / L0), giving players an instinctive ear for the snap limit."]),
    bl(AU, [{ t: "Music stems: ", b: true }, "Minimalist felt-piano and warm synth pads swell during long uninterrupted swing chains."]),
    p(AU, ["Supports ", { mention: PG.tether }, " feedback and ", { mention: PG.narr }, " logs. #audio"]),
  );

  // HUD & accessibility
  const UI = PG.ui;
  blocks.push(
    p(UI, "A calm cockpit overlay designed to stay readable on both 27-inch monitors and the Steam Deck."),
    h(UI, 2, "Readability rules"),
    bl(UI, "Anchor states use both color AND shape (diamond = safe, triangle = straining, broken X = severed)"),
    bl(UI, "Subtitles support speaker tags, background opacity slider, and scale up to 140%"),
    bl(UI, "Reduce-motion toggle softens camera sway, nebula parallax, and screen shake"),
    p(UI, ["See ", { mention: PG.art }, " for color contrast targets. #ui #accessibility"]),
  );

  // Dev journal & entries
  blocks.push(
    p(PG.journal, "Weekly engineering and design notes from building Hollow Orbit."),
    bl(PG.journal, [{ mention: PG.wk41 }, " — Verlet stability under spin, playtest 0.7 readiness."]),
    bl(PG.journal, [{ mention: PG.wk40 }, " — Greyboxed Sectors 01–02 and tuned recovery rings."]),
    bl(PG.journal, [{ mention: PG.wk39 }, " — First pass on suit acoustics and tension harmonics."]),
    p(PG.journal, "#journal #devlog"),
  );

  blocks.push(
    h(PG.wk41, 2, "What changed"),
    p(PG.wk41, "The tether finally holds under spin. Moving distance constraints ahead of angular rotation eliminated the jittery whips we saw in build 0.6."),
    block(PG.wk41, "callout", { tone: "tip", content: runs("Build 0.7 is ready for the weekend playtest.") }),
    h(PG.wk41, 2, "Next session"),
    td(PG.wk41, "Test the gravity wells with 3+ chained swings"),
    td(PG.wk41, "Review controller rumble curves"),
    td(PG.wk41, "Verify colour-blind anchor glyphs"),
    p(PG.wk41, ["Linked from ", { mention: PG.tether }, ". #physics #playtest"]),
  );

  blocks.push(
    h(PG.wk40, 2, "Highlights"),
    p(PG.wk40, "Finished greybox station rings for Sector 01 and Sector 02. Playtesters immediately found better lines once we removed the extra arrow signs."),
    bl(PG.wk40, "Cut average recovery time after a missed anchor from 6 s down to 1.8 s"),
    bl(PG.wk40, "Swapped harsh red sparks for softer amber warning arcs"),
    p(PG.wk40, ["Notes folded into ", { mention: PG.orbit }, ". #worldgen #playtest"]),
  );

  blocks.push(
    h(PG.wk39, 2, "Highlights"),
    p(PG.wk39, "Recorded metallic latch Foley using an old bicycle brake cable and a contact mic. Surprisingly close to zero-G tension."),
    bl(PG.wk39, "Prototyped adaptive tension synth mapped to Verlet stretch ratio"),
    bl(PG.wk39, "Added subtle radio crackle preset for the Captain's logs"),
    p(PG.wk39, ["Spec updated in ", { mention: PG.audio }, ". #audio"]),
  );

  // Roadmap 2027
  blocks.push(
    p(PG.road, "High-level milestone plan for Hollow Orbit heading toward public demo and 1.0 launch."),
    h(PG.road, 2, "Q1 — Vertical Slice (Build 0.8)"),
    td(PG.road, "Lock Sector 01 & 02 traversal pacing", true),
    td(PG.road, "Finalize colour-blind safe palette and HUD glyphs"),
    td(PG.road, "Complete all six Captain's log VO recordings"),
    h(PG.road, 2, "Q2 — Public Demo & Next Fest"),
    td(PG.road, "Ship Steam Deck verified demo build"),
    td(PG.road, "Deliver store capsule art and 90-second gameplay trailer"),
    td(PG.road, "Run open telemetry check on Sector 01 drop-off points"),
    h(PG.road, 2, "Q3–Q4 — Content Complete & Release"),
    td(PG.road, "Build Sector 03 finale & ending sequence"),
    td(PG.road, "Localization pass & accessibility QA"),
    td(PG.road, "Launch 1.0 on PC and Steam Deck"),
    p(PG.road, ["Tracked week-by-week in ", { mention: PG.sprint }, " and ", { mention: PG.calendar }, ". #roadmap"]),
  );

  const dashboards = {
    [PG.pulse]: {
      widgets: [
        { id: "w_kpi", type: "chart", x: 0, y: 0, w: 3, h: 2, title: "Tasks tracked", databaseId: DB, chart: { chartType: "kpi", aggregation: "count", sort: "x" } },
        { id: "w_pts", type: "chart", x: 3, y: 0, w: 3, h: 2, title: "Points planned", databaseId: DB, chart: { chartType: "kpi", aggregation: "sum", yPropertyId: "p_est", sort: "x" } },
        { id: "w_status", type: "chart", x: 6, y: 0, w: 6, h: 4, title: "Tasks by status", databaseId: DB, chart: { chartType: "bar", xPropertyId: "p_status", aggregation: "count", sort: "x" } },
        { id: "w_prio", type: "chart", x: 0, y: 2, w: 6, h: 4, title: "Priority mix", databaseId: DB, chart: { chartType: "donut", xPropertyId: "p_priority", aggregation: "count", sort: "x" } },
        { id: "w_due", type: "chart", x: 6, y: 4, w: 6, h: 4, title: "Points due by week", databaseId: DB, chart: { chartType: "area", xPropertyId: "p_due", bucket: "week", yPropertyId: "p_est", aggregation: "sum", sort: "x" } },
        { id: "w_text", type: "text", x: 0, y: 6, w: 6, h: 2, title: "Focus", text: "Ship the tether. Everything else is garnish." },
      ],
      filters: [],
    },
  };

  return {
    workspaces: [{
      id: WS,
      name: "Hollow Orbit",
      icon: "symbol:star",
      settingsJson: JSON.stringify({ theme: "dark", accent: "blue", description: "Indie studio workspace" }),
      schemaVersion: 1,
      revision: 1,
      createdAt: stamp(-60),
      updatedAt: stamp(-1),
    }],
    pages: [...pages, ...recordPages],
    blocks,
    databases: [{ id: DB, pageId: PG.sprint, workspaceId: WS, nextUniqueId: 101 + TASKS.length }],
    properties,
    views,
    records,
    dashboards,
  };
}
