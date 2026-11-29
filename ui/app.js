"use strict";

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

// Verified Evoworks 0x36B0 QMK/VIA V3 effect IDs
const KEY_EFFECTS = [
  { id: 1, label: "Fixe", anim: "solid" },
  { id: 5, label: "Respiration", anim: "pulse" },
  { id: 12, label: "Cycle complet", anim: "rainbow" },
  { id: 13, label: "Arc-en-ciel horizontal", anim: "rainbow" },
  { id: 17, label: "Chevron arc-en-ciel", anim: "rainbow" },
  { id: 24, label: "Gouttes", anim: "pulse" },
  { id: 31, label: "Réactif à la frappe", anim: "solid" },
  { id: 42, label: "Étoiles", anim: "pulse" },
  { id: 0, label: "Éteint", anim: "off" }
];

const STRIP_EFFECTS = [
  { id: 9, label: "Fixe", anim: "solid" },
  { id: 7, label: "Respiration", anim: "pulse" },
  { id: 1, label: "Vague", anim: "pulse" },
  { id: 5, label: "Vague RGB", anim: "rainbow" },
  { id: 6, label: "Spectre", anim: "rainbow" },
  { id: 8, label: "Respiration RGB", anim: "rainbow" },
  { id: 0, label: "Éteint", anim: "off" }
];

const PALETTE = [
  ["Menthe", "#7ee8c1"],
  ["Lavande", "#bda2f7"],
  ["Pêche", "#ffb191"],
  ["Bleu", "#85b6ff"],
  ["Corail", "#ff7e8d"],
  ["Ambre", "#ffc23d"],
  ["Blanc", "#eef4ff"]
];

const THEMES = [
  { id: "dusk", label: "Dusk" },
  { id: "sunrise", label: "Sunrise" },
  { id: "meadow", label: "Meadow" }
];

const DEFAULTS = {
  Bureau: {
    keys: { color: "#7ee8c1", level: 70, speed: 45, effect: 1 },
    strip: { color: "#bda2f7", level: 75, speed: 50, effect: 9 }
  },
  Crépuscule: {
    keys: { color: "#bda2f7", level: 65, speed: 50, effect: 1 },
    strip: { color: "#ffb191", level: 85, speed: 55, effect: 7 }
  },
  Nuit: {
    keys: { color: "#85b6ff", level: 25, speed: 35, effect: 1 },
    strip: { color: "#7ee8c1", level: 0, speed: 40, effect: 0 }
  }
};

const PREFIX = "evo75.profil.v2.";
const LEGACY_PREFIX = "evo75.profil.v1.";
const THEME_KEY = "evo75.theme.v1";

let slot = "Bureau";
let zone = "keys";
let currentTheme = "dusk";
let lastRows = [];
let lastVia = null;
let saveTimer = null;
const profiles = structuredClone(DEFAULTS);

function effectListFor(part) {
  return part === "keys" ? KEY_EFFECTS : STRIP_EFFECTS;
}

function findEffect(part, id) {
  const list = effectListFor(part);
  return list.find((item) => item.id === id) || list[0];
}

function mapLegacyEffect(part, value) {
  if (typeof value === "number") return value;
  if (value === "off") return 0;
  if (value === "pulse") return part === "keys" ? 5 : 7;
  return part === "keys" ? 1 : 9;
}

function normalizeZone(part, z, fallback) {
  if (!z || typeof z !== "object") return structuredClone(fallback);
  const color = /^#[0-9a-f]{6}$/i.test(z.color) ? z.color.toLowerCase() : fallback.color;
  const level = Number.isFinite(z.level) ? Math.max(0, Math.min(100, Math.round(z.level))) : fallback.level;
  const speed = Number.isFinite(z.speed) ? Math.max(0, Math.min(100, Math.round(z.speed))) : fallback.speed;
  const rawEffect = mapLegacyEffect(part, z.effect);
  const effect = effectListFor(part).some((e) => e.id === rawEffect) ? rawEffect : fallback.effect;
  return { color, level, speed, effect };
}

function restore() {
  for (const name of Object.keys(DEFAULTS)) {
    try {
      const raw = localStorage.getItem(PREFIX + name) || localStorage.getItem(LEGACY_PREFIX + name);
      if (!raw) continue;
      const stored = JSON.parse(raw);
      profiles[name] = {
        keys: normalizeZone("keys", stored.keys, DEFAULTS[name].keys),
        strip: normalizeZone("strip", stored.strip, DEFAULTS[name].strip)
      };
    } catch { /* Conserve les valeurs par défaut. */ }
  }
  try {
    const selected = localStorage.getItem(PREFIX + "active") || localStorage.getItem(LEGACY_PREFIX + "active");
    if (selected && Object.hasOwn(profiles, selected)) slot = selected;
  } catch { /* Stockage indisponible. */ }
  try {
    const savedTheme = localStorage.getItem(THEME_KEY);
    if (THEMES.some((t) => t.id === savedTheme)) currentTheme = savedTheme;
  } catch { /* Stockage indisponible. */ }
}

function applyTheme(id, persist = true) {
  const theme = THEMES.find((t) => t.id === id) || THEMES[0];
  currentTheme = theme.id;
  document.documentElement.dataset.theme = theme.id;
  $("#theme-label").textContent = "Thème : " + theme.label;
  for (const btn of $$("[data-theme-pick]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.themePick === theme.id));
  }
  if (persist) {
    try { localStorage.setItem(THEME_KEY, theme.id); } catch { /* Ignore */ }
  }
}

function cycleTheme() {
  const idx = THEMES.findIndex((t) => t.id === currentTheme);
  applyTheme(THEMES[(idx + 1) % THEMES.length].id, true);
}

function showToast(text, kind = "ok") {
  const host = $("#toast");
  const item = document.createElement("div");
  item.className = "toast glass strong " + kind;
  item.textContent = text;
  host.append(item);
  setTimeout(() => item.remove(), 4200);
}

function flashSaved(text = "Enregistré") {
  const el = $("#save-status");
  el.textContent = text;
  el.classList.add("show");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => el.classList.remove("show"), 2000);
}

function rgbToQmkHs(hexColor) {
  const [r, g, b] = hexColor.slice(1).match(/../g).map((v) => parseInt(v, 16));
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  let h = 0;
  if (delta) {
    h = max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta;
  }
  return [
    Math.round((((h + 6) % 6) / 6) * 255),
    max ? Math.round((delta / max) * 255) : 0
  ];
}

function qmkHsToHex(hue, sat) {
  const h = (hue / 255) * 6;
  const s = sat / 255;
  const c = s;
  const x = c * (1 - Math.abs((h % 2) - 1));
  const m = 1 - c;
  let r = 0, g = 0, b = 0;
  if (h < 1) [r, g, b] = [c, x, 0];
  else if (h < 2) [r, g, b] = [x, c, 0];
  else if (h < 3) [r, g, b] = [0, c, x];
  else if (h < 4) [r, g, b] = [0, x, c];
  else if (h < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (n) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
  return "#" + toHex(r) + toHex(g) + toHex(b);
}

function ledColor(z) {
  const level = z.effect === 0 ? 0 : z.level;
  return "color-mix(in srgb, " + z.color + " " + level + "%, #15192e)";
}

function populateEffects() {
  const select = $("#effect");
  select.replaceChildren();
  for (const item of effectListFor(zone)) {
    select.add(new Option(item.label, String(item.id)));
  }
}

function chooseProfile(name) {
  if (!Object.hasOwn(profiles, name)) return;
  slot = name;
  try { localStorage.setItem(PREFIX + "active", name); } catch { /* Ignore */ }
  $("#slot").value = name;
  showPage("lighting");
  renderEditor();
}

function edit(change) {
  Object.assign(profiles[slot][zone], change);
  try {
    localStorage.setItem(PREFIX + slot, JSON.stringify(profiles[slot]));
    flashSaved("Enregistré sur ce PC");
  } catch {
    flashSaved("Aperçu modifié");
  }
  renderEditor();
}

function showPage(page) {
  for (const section of $$("#view > section")) section.hidden = section.id !== page;
  for (const button of $$("#rail .rail-item")) {
    if (button.dataset.page === page) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  document.body.dataset.art = page === "lighting" ? "sharp" : "soft";
  if (page === "profiles") renderProfiles();
  if (page === "diagnostic") scan();
  $("#view").scrollTo(0, 0);
}

function makeKeys() {
  const rows = [
    ["Esc:1:m", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "Prt:1:m", "Del:1:m"],
    ["~", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "−", "+", "Back:2:m", "Home:1:m"],
    ["Tab:1.5:m", "Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "[", "]", "\\:1.5:m", "PgUp:1:m"],
    ["Caps:1.75:m", "A", "S", "D", "F", "G", "H", "J", "K", "L", ";", "’", "Enter:2.25:m", "PgDn:1:m"],
    ["Shift:2.25:m", "Z", "X", "C", "V", "B", "N", "M", ",", ".", "/", "Shift:1.75:m", "↑:1:m", "End:1:m"],
    ["Ctrl:1.25:m", "Win:1.25:m", "Alt:1.25:m", " :6.25", "Alt:1:m", "Fn:1:m", "Ctrl:1:m", "←:1:m", "↓:1:m", "→:1:m"]
  ];
  for (const [index, keys] of rows.entries()) {
    const row = document.createElement("div");
    row.className = "key-row";
    for (const item of keys) {
      const [label, width, mod] = item.split(":");
      const key = document.createElement("span");
      key.className = mod ? "key mod" : "key";
      key.textContent = label;
      if (width) key.style.setProperty("--units", width);
      row.append(key);
      if (index === 0 && label === "F12") {
        const badge = document.createElement("i");
        badge.className = "badge";
        row.append(badge);
      }
    }
    $("#keybed").append(row);
  }
}

function setSliderFill(input, value) {
  input.value = String(value);
  input.style.setProperty("--pct", value + "%");
}

function renderShortcuts() {
  const list = $("#shortcuts");
  list.replaceChildren();
  const rows = zone === "keys"
    ? [
        ["Allumer / éteindre", ["Fn", "K"]],
        ["Changer d’effet", ["Fn", "[", "]"]],
        ["Direction / teinte", ["Fn", ";", "’"]]
      ]
    : [
        ["Allumer / éteindre", ["Fn", "O"]],
        ["Changer d’effet", ["Fn", "P"]],
        ["Luminosité + / −", ["Fn", "I", "U"]],
        ["Teinte + / −", ["Fn", "R", "E"]]
      ];

  for (const [label, keys] of rows) {
    const item = document.createElement("div");
    item.className = "row-item";
    const text = document.createElement("span");
    text.className = "row-label";
    text.textContent = label;
    const combo = document.createElement("div");
    combo.className = "row-control keycap-combo";
    keys.forEach((k, idx) => {
      if (idx > 0) {
        const sep = document.createElement("span");
        sep.className = "keycap-sep";
        sep.textContent = idx === 1 ? "+" : "/";
        combo.append(sep);
      }
      const cap = document.createElement("kbd");
      cap.className = "keycap";
      cap.textContent = k;
      combo.append(cap);
    });
    item.append(text, combo);
    list.append(item);
  }
}

function renderEditor() {
  const profile = profiles[slot];
  const z = profile[zone];
  const meta = findEffect(zone, z.effect);
  const isOff = z.effect === 0;
  const isSolid = meta.anim === "solid";

  populateEffects();
  $("#effect").value = String(z.effect);
  $("#color").value = z.color;
  $("#hex-readout").textContent = z.color.toUpperCase();
  setSliderFill($("#level"), z.level);
  $("#percent").textContent = z.level + " %";
  setSliderFill($("#speed"), z.speed);
  $("#speed-percent").textContent = z.speed + " %";

  $("#level").disabled = isOff;
  $("#color").disabled = isOff;
  $("#speed").disabled = isOff || isSolid;
  for (const swatch of $$(".swatch")) {
    swatch.disabled = isOff;
    swatch.setAttribute("aria-pressed", String(swatch.dataset.color === z.color));
  }
  for (const button of $$("[data-zone]")) {
    button.setAttribute("aria-pressed", String(button.dataset.zone === zone));
  }

  document.documentElement.style.setProperty("--key-color", ledColor(profile.keys));
  document.documentElement.style.setProperty("--strip-color", ledColor(profile.strip));

  const keybed = $("#keybed");
  const kAnim = findEffect("keys", profile.keys.effect).anim;
  const sAnim = findEffect("strip", profile.strip.effect).anim;
  keybed.classList.toggle("anim-pulse-keys", kAnim === "pulse" && profile.keys.level > 0);
  keybed.classList.toggle("anim-rainbow-keys", kAnim === "rainbow" && profile.keys.level > 0);
  keybed.classList.toggle("anim-pulse-strip", sAnim === "pulse" && profile.strip.level > 0);
  keybed.classList.toggle("anim-rainbow-strip", sAnim === "rainbow" && profile.strip.level > 0);
  keybed.style.setProperty("--keys-dur", (3.0 - (profile.keys.speed / 100) * 2.1).toFixed(2) + "s");
  keybed.style.setProperty("--strip-dur", (2.8 - (profile.strip.speed / 100) * 1.9).toFixed(2) + "s");

  $("#chip-profile").textContent = "Profil : " + slot;
  renderShortcuts();
}

function renderProfiles() {
  const host = $("#profile-list");
  host.replaceChildren();
  for (const [name, profile] of Object.entries(profiles)) {
    const card = document.createElement("article");
    card.className = "glass profile-card" + (name === slot ? " active" : "");

    const top = document.createElement("div");
    top.className = "profile-top";
    const orb = document.createElement("div");
    orb.className = "profile-orb";
    orb.style.setProperty("--a", ledColor(profile.keys));
    orb.style.setProperty("--b", ledColor(profile.strip));

    const meta = document.createElement("div");
    meta.className = "profile-meta";
    const title = document.createElement("strong");
    title.textContent = name;
    const note = document.createElement("small");
    note.textContent =
      "Touches : " + findEffect("keys", profile.keys.effect).label + " (" + profile.keys.level + " %) · " +
      "Bandeau : " + findEffect("strip", profile.strip.effect).label + " (" + profile.strip.level + " %)";
    meta.append(title, note);
    top.append(orb, meta);

    const actions = document.createElement("div");
    actions.className = "profile-actions";
    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.className = name === slot ? "btn sm primary" : "btn sm";
    selectBtn.textContent = name === slot ? "Profil actif" : "Ouvrir";
    selectBtn.onclick = () => chooseProfile(name);

    const pushBtn = document.createElement("button");
    pushBtn.type = "button";
    pushBtn.className = "btn sm";
    pushBtn.textContent = "Appliquer";
    pushBtn.onclick = () => {
      chooseProfile(name);
      applyLighting();
    };

    actions.append(selectBtn, pushBtn);
    card.append(top, actions);
    host.append(card);
  }
}

const hex4 = (n) => "0x" + n.toString(16).toUpperCase().padStart(4, "0");
const vidPid = (v, p) =>
  v.toString(16).toUpperCase().padStart(4, "0") + ":" + p.toString(16).toUpperCase().padStart(4, "0");

function updateConnectionIndicators(rows) {
  lastRows = rows;
  const hasUsb = rows.some((r) => r.connection === "USB");
  const hasRf = rows.some((r) => r.connection === "2,4 GHz");
  const hasVia = rows.some((r) => r.via_ready);

  const dot = $("#status-dot");
  dot.classList.remove("online", "warn");

  const chipLink = $("#chip-link");
  chipLink.classList.remove("ok", "warn");

  if (hasUsb) {
    dot.classList.add("online");
    $("#connection").textContent = hasRf ? "USB · 2,4 GHz" : "Evo75 USB";
    $("#connection-sub").textContent = hasVia ? "Mode filaire VIA prêt" : "USB détecté";
    chipLink.classList.add("ok");
    chipLink.innerHTML = '<i class="dot online"></i><span>USB filaire détecté</span>';
  } else if (hasRf) {
    dot.classList.add("warn");
    $("#connection").textContent = "EVO75 2.4G";
    $("#connection-sub").textContent = "Dongle sans fil · USB requis";
    chipLink.classList.add("warn");
    chipLink.innerHTML = '<i class="dot warn"></i><span>2,4 GHz uniquement</span>';
  } else {
    $("#connection").textContent = "Evo75 absent";
    $("#connection-sub").textContent = "Branche le câble USB-C";
    chipLink.innerHTML = '<i class="dot"></i><span>Clavier non détecté</span>';
  }

  $("#wireless-banner").hidden = !(hasRf && !hasUsb);
}

async function scan() {
  const button = $("#scan");
  if (button.disabled) return;
  button.disabled = true;
  $("#connection").textContent = "Recherche…";
  try {
    const rows = await window.__TAURI__.core.invoke("scan");
    updateConnectionIndicators(rows);
    $("#interfaces").hidden = rows.length === 0;
    $("#empty-hid").hidden = rows.length > 0;
    const viaCount = rows.filter((r) => r.via_ready).length;
    $("#device-summary").textContent = rows.length
      ? rows.length + " collection(s) HID · " + viaCount + " interface(s) Raw HID (0xFF60)"
      : "Aucun périphérique 36B0 détecté.";

    const body = $("#interfaces tbody");
    body.replaceChildren();
    for (const row of rows) {
      const tr = body.insertRow();
      const cells = [
        row.product,
        row.connection,
        vidPid(row.vendor_id, row.product_id),
        String(row.interface),
        hex4(row.usage_page),
        hex4(row.usage)
      ];
      for (const value of cells) {
        const td = tr.insertCell();
        td.textContent = value;
        if (value.includes(":") || value.startsWith("0x")) td.className = "mono";
      }
      const badgeCell = tr.insertCell();
      const chip = document.createElement("span");
      chip.className = "chip " + (row.via_ready ? (row.connection === "USB" ? "ok" : "warn") : "");
      chip.textContent = row.via_ready
        ? (row.connection === "USB" ? "VIA USB" : "VIA 2,4G")
        : "HID";
      badgeCell.append(chip);
    }
  } catch (error) {
    updateConnectionIndicators([]);
    $("#interfaces").hidden = true;
    $("#empty-hid").hidden = false;
    $("#device-summary").textContent = "Échec du scan HID : " + String(error);
  } finally {
    button.disabled = false;
  }
}

function buildZonePayload(part, z) {
  const [hue, saturation] = rgbToQmkHs(z.color);
  return {
    effect: z.effect,
    brightness: z.effect === 0 ? 0 : z.level,
    speed: z.speed,
    hue,
    saturation
  };
}

function syncFromViaReport(report) {
  lastVia = report;
  const chipVia = $("#chip-via");
  chipVia.classList.remove("warn");
  chipVia.classList.add("ok");
  chipVia.textContent = report.connection + " · VIA V" + report.version;
  $("#diag-via-summary").textContent =
    report.product + " (" + vidPid(0x36b0, report.product_id) + ") · VIA V" + report.version + " · " + report.transport;
  $("#diag-descriptor").textContent = report.descriptor;
  $("#via-result").textContent = report.message;
}

function applyHardwareStateToProfile(report) {
  const p = profiles[slot];
  p.keys = normalizeZone("keys", {
    effect: report.keys.effect,
    level: report.keys.brightness,
    speed: report.keys.speed,
    color: qmkHsToHex(report.keys.hue, report.keys.saturation)
  }, p.keys);
  if (report.strip) {
    p.strip = normalizeZone("strip", {
      effect: report.strip.effect,
      level: report.strip.brightness,
      speed: report.strip.speed,
      color: qmkHsToHex(report.strip.hue, report.strip.saturation)
    }, p.strip);
  }
  try { localStorage.setItem(PREFIX + slot, JSON.stringify(p)); } catch { /* Ignore */ }
  renderEditor();
}

function setViaBusy(busy, message) {
  $("#probe").disabled = busy;
  $("#apply-lighting").disabled = busy;
  $("#diag-probe").disabled = busy;
  if (message) $("#via-result").textContent = message;
}

async function probeVia() {
  setViaBusy(true, "Interrogation VIA V3 en cours…");
  try {
    const report = await window.__TAURI__.core.invoke("probe_via");
    syncFromViaReport(report);
    applyHardwareStateToProfile(report);
    showToast(report.message, "ok");
  } catch (error) {
    const msg = String(error);
    $("#via-result").textContent = msg;
    $("#diag-via-summary").textContent = msg;
    const chipVia = $("#chip-via");
    chipVia.classList.remove("ok");
    chipVia.classList.add("warn");
    chipVia.textContent = "VIA indisponible";
    showToast(msg, "error");
  } finally {
    setViaBusy(false);
  }
}

async function applyLighting() {
  setViaBusy(true, "Envoi du profil et sauvegarde EEPROM…");
  try {
    const p = profiles[slot];
    const request = {
      keys: buildZonePayload("keys", p.keys),
      strip: buildZonePayload("strip", p.strip)
    };
    const report = await window.__TAURI__.core.invoke("apply_lighting", { request });
    syncFromViaReport(report);
    showToast(report.message, "ok");
  } catch (error) {
    const msg = String(error);
    $("#via-result").textContent = msg;
    const chipVia = $("#chip-via");
    chipVia.classList.remove("ok");
    chipVia.classList.add("warn");
    chipVia.textContent = "Échec VIA";
    showToast(msg, "error");
  } finally {
    setViaBusy(false);
  }
}

function resetProfiles() {
  for (const [name, data] of Object.entries(DEFAULTS)) {
    profiles[name] = structuredClone(data);
    try { localStorage.removeItem(PREFIX + name); } catch { /* Ignore */ }
  }
  renderProfiles();
  renderEditor();
  showToast("Profils réinitialisés par défaut.", "ok");
}

function init() {
  restore();
  applyTheme(currentTheme, false);
  makeKeys();

  for (const name of Object.keys(profiles)) {
    $("#slot").add(new Option(name, name));
  }
  $("#slot").value = slot;
  $("#slot").onchange = (event) => chooseProfile(event.target.value);

  for (const button of $$("[data-page]")) {
    button.onclick = () => showPage(button.dataset.page);
  }
  for (const button of $$("[data-zone]")) {
    button.onclick = () => {
      zone = button.dataset.zone;
      renderEditor();
    };
  }
  for (const button of $$("[data-theme-pick]")) {
    button.onclick = () => applyTheme(button.dataset.themePick, true);
  }
  $("#theme-cycle").onclick = cycleTheme;

  for (const [name, color] of PALETTE) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "swatch";
    button.title = name;
    button.setAttribute("aria-label", name);
    button.dataset.color = color;
    button.style.setProperty("--swatch", color);
    button.onclick = () => edit({ color });
    $("#palette").append(button);
  }

  $("#effect").onchange = (e) => edit({ effect: Number(e.target.value) });
  $("#color").oninput = (e) => edit({ color: e.target.value.toLowerCase() });
  $("#level").oninput = (e) => edit({ level: Number(e.target.value) });
  $("#speed").oninput = (e) => edit({ speed: Number(e.target.value) });

  $("#scan").onclick = scan;
  $("#probe").onclick = probeVia;
  $("#diag-probe").onclick = probeVia;
  $("#apply-lighting").onclick = applyLighting;
  $("#reset-profiles").onclick = resetProfiles;

  $("#official").onclick = async () => {
    $("#open-error").textContent = "";
    try {
      await window.__TAURI__.core.invoke("open_configurator");
    } catch (error) {
      $("#open-error").textContent = "Ouverture impossible : " + String(error);
    }
  };

  renderEditor();
  scan();
}

init();
