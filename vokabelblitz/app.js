'use strict';
/* Vokabelblitz – Karteikarten-App, komplett offline (localStorage + Service Worker). */

/* ---------- Hilfsfunktionen ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const app = $('#app');
const DAY = 864e5;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-5);
const shuffle = arr => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pad = n => String(n).padStart(2, '0');
const dateKey = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const today = () => dateKey(Date.now());
const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function toast(msg, ms = 2200) {
  const t = $('#toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), ms);
}

const LANGS = [
  ['', '– ohne Sprachausgabe –'], ['de-DE', 'Deutsch'], ['en-GB', 'Englisch (UK)'], ['en-US', 'Englisch (US)'],
  ['fr-FR', 'Französisch'], ['es-ES', 'Spanisch'], ['it-IT', 'Italienisch'], ['pt-PT', 'Portugiesisch'], ['pt-BR', 'Portugiesisch (BR)'],
  ['nl-NL', 'Niederländisch'], ['sv-SE', 'Schwedisch'], ['da-DK', 'Dänisch'], ['nb-NO', 'Norwegisch'], ['fi-FI', 'Finnisch'],
  ['pl-PL', 'Polnisch'], ['cs-CZ', 'Tschechisch'], ['hu-HU', 'Ungarisch'], ['ro-RO', 'Rumänisch'], ['hr-HR', 'Kroatisch'],
  ['ru-RU', 'Russisch'], ['uk-UA', 'Ukrainisch'], ['el-GR', 'Griechisch'], ['tr-TR', 'Türkisch'], ['ar-SA', 'Arabisch'],
  ['he-IL', 'Hebräisch'], ['hi-IN', 'Hindi'], ['ja-JP', 'Japanisch'], ['zh-CN', 'Chinesisch'], ['ko-KR', 'Koreanisch'],
  ['la', 'Latein (ohne Stimme)'],
];
const langName = code => (LANGS.find(l => l[0] === code) || [, ''])[1];
const CHARS = {
  de: 'ä ö ü ß Ä Ö Ü', fr: 'é è ê ë à â ç î ï ô û ù œ', es: 'á é í ó ú ñ ü ¿ ¡', it: 'à è é ì ò ù',
  pt: 'á â ã à ç é ê í ó ô õ ú', sv: 'å ä ö', da: 'æ ø å', nb: 'æ ø å', fi: 'ä ö', pl: 'ą ć ę ł ń ó ś ź ż',
  cs: 'á č ď é ě í ň ó ř š ť ú ů ý ž', hu: 'á é í ó ö ő ú ü ű', ro: 'ă â î ș ț', hr: 'č ć đ š ž', tr: 'ç ğ ı İ ö ş ü',
};

/* ---------- Speicher ---------- */
const DEFAULT_SETTINGS = { newPerDay: 20, ttsRate: 0.95, typos: true, retype: true, advanceMs: 650, autoSpeak: false, roundSize: 7 };
const SETTING_RANGE = { newPerDay: [0, 500, 1], roundSize: [3, 30, 1], advanceMs: [0, 2000, 1], ttsRate: [0.5, 1.5, 0] };
// Gültiger Wert einer Einstellung oder undefined (leeres Feld, falscher Typ)
function cleanSetting(k, v) {
  if (typeof DEFAULT_SETTINGS[k] === 'boolean') return typeof v === 'boolean' ? v : undefined;
  if (!Object.hasOwn(SETTING_RANGE, k) || v === '' || v === null || typeof v === 'boolean' || !Number.isFinite(+v)) return undefined;
  const [min, max, whole] = SETTING_RANGE[k], n = Math.min(max, Math.max(min, +v));
  return whole ? Math.round(n) : n;
}
const cleanSettings = o => Object.fromEntries(Object.entries(DEFAULT_SETTINGS).map(([k, d]) => {
  // 0 Karten pro Runde stammt aus einem geleerten Feld früherer Fassungen, nicht aus einer Wahl
  const v = k === 'roundSize' && +o?.[k] <= 0 ? undefined : cleanSetting(k, o?.[k]);
  return [k, v === undefined ? d : v];
}));

/* Zwei Tabs: Stände zusammenführen. base = letzter gemeinsamer Stand, mine = dieser Tab, theirs = im Speicher.
   mine wird an Ort und Stelle geändert, weil offene Ansichten auf Sets und Karten zeigen.
   Haben beide dasselbe Feld geändert, gilt dieser Tab. */
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const isList = l => Array.isArray(l) && l.every(x => isObj(x) && typeof x.id === 'string');
const WHOLE = ['srs', 'pin'], COUNTERS = ['days', 'newIntro'], LATEST = ['used', 'updated'];
function merge(base, mine, theirs, key = '') {
  if (same(theirs, base)) return mine;
  if (isList(mine) && isList(theirs)) return mergeList(isList(base) ? base : [], mine, theirs);
  if (isObj(mine) && isObj(theirs) && !WHOLE.includes(key)) {
    const b = isObj(base) ? base : {};
    for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      if (k === '__proto__') continue;
      const inBase = Object.hasOwn(b, k);
      if (!Object.hasOwn(mine, k)) { if (!inBase) mine[k] = theirs[k]; }
      else if (!Object.hasOwn(theirs, k)) { if (inBase && same(mine[k], b[k])) delete mine[k]; }
      else if (COUNTERS.includes(key)) mine[k] = mine[k] + theirs[k] - (b[k] || 0);
      else if (key === 'best' && !same(mine[k], b[k]) && !same(theirs[k], b[k])) mine[k] = k.startsWith('match') ? Math.min(mine[k], theirs[k]) : Math.max(mine[k], theirs[k]);
      else mine[k] = merge(b[k], mine[k], theirs[k], k);
    }
    return mine;
  }
  if (LATEST.includes(key)) return Math.max(mine || 0, theirs || 0);
  return same(mine, base) ? theirs : mine;
}
// Gelöscht bleibt gelöscht, außer die andere Seite hat den Inhalt (nicht nur den Lernstand) geändert
function mergeList(base, mine, theirs) {
  const map = l => new Map(l.map(x => [x.id, x])); const b = map(base), t = map(theirs), m = map(mine);
  const edited = (x, o) => ['updated', 'a', 'b', 'note', 'img', 'name'].some(k => x[k] !== o[k]);
  const out = [];
  for (const x of mine) {
    const o = b.get(x.id), y = t.get(x.id);
    if (y) out.push(merge(o, x, y)); else if (!o || edited(x, o)) out.push(x);
  }
  for (const y of theirs) { const o = b.get(y.id); if (!m.has(y.id) && (!o || edited(y, o))) out.push(y); }
  mine.length = 0; for (const x of out) mine.push(x);
  return mine;
}
const Store = {
  key: 'vokabelblitz.v1',
  data: null,
  raw: null, // zuletzt gelesener oder geschriebener Text: der gemeinsame Stand mit anderen Tabs
  load() {
    let raw = null;
    try { raw = localStorage.getItem(this.key); this.data = JSON.parse(raw); } catch (e) { this.data = null; }
    this.raw = raw;
    const usable = this.data && Array.isArray(this.data.sets);
    if (!usable) {
      // unlesbare Daten nie überschreiben, sondern beiseitelegen
      if (raw) try { localStorage.setItem(this.key + '.defekt', raw); } catch (e) { /* voll */ }
      this.data = { v: 2, sets: [sampleSet()], folders: [], stats: {}, ui: {} };
    }
    this.data.settings = cleanSettings(this.data.settings);
    this.data.stats = { days: {}, newIntro: {}, best: {}, ...(this.data.stats || {}) };
    this.data.ui = this.data.ui || {};
    this.data.folders = Array.isArray(this.data.folders) ? this.data.folders : [];
    if (this.data.v !== 2) {
      // Version 1 → 2: Lernstand pro Abfragerichtung. Der alte Stand bleibt als Kopie liegen.
      try { localStorage.setItem(this.key + '.bak', raw); } catch (e) { /* voll */ }
      this.data.sets = this.data.sets.map(cleanSet);
      this.data.v = 2;
      this.save();
    }
    const ni = this.data.stats.newIntro;
    for (const k of Object.keys(ni)) if (k.includes(':') && !k.startsWith(today() + ':')) delete ni[k];
    // sofort ablegen, sonst erzeugt ein zweiter Tab sein eigenes Beispiel-Set
    if (raw === null) this.save();
  },
  // Änderungen eines anderen Tabs übernehmen; true, wenn es welche gab
  sync() {
    let raw = null, theirs = null, base = null;
    try { raw = localStorage.getItem(this.key); } catch (e) { return false; }
    if (raw === null || raw === this.raw) return false;
    try { theirs = JSON.parse(raw); } catch (e) { /* unlesbar */ }
    if (!theirs || !Array.isArray(theirs.sets)) {
      try { localStorage.setItem(this.key + '.defekt', raw); } catch (e) { /* voll */ }
      this.raw = raw; return false;
    }
    try { base = JSON.parse(this.raw); } catch (e) { /* kein gemeinsamer Stand */ }
    merge(base || {}, this.data, theirs); this.data.settings = Object.assign(this.data.settings, cleanSettings(this.data.settings));
    this.raw = raw; return true;
  },
  save() {
    if (this.sync()) refreshSoon();
    const next = JSON.stringify(this.data);
    try { localStorage.setItem(this.key, next); this.raw = next; }
    catch (e) { toast('Speichern fehlgeschlagen – Speicher voll? Bitte Backup exportieren.', 5000); }
    updateBadge();
  },
};
const S = () => Store.data.settings;
const realSet = id => Store.data.sets.find(s => s.id === id);
const getFolder = id => Store.data.folders.find(f => f.id === id);
// Neben echten Sets gibt es zusammengesetzte: "hard" (schwierige Wörter), "f-<Ordner>", "m-<Set>-<Set>…"
function getSet(id) {
  const real = realSet(id); if (real || !id) return real;
  if (id === 'hard') return combine('hard', 'Schwierige Wörter', Store.data.sets, { hardOnly: true, desc: 'Alles, was du zuletzt mindestens zweimal falsch hattest. Richtige Antworten räumen die Liste wieder leer.' });
  if (id.startsWith('f-')) { const f = getFolder(id.slice(2)); return f && combine(id, f.name, Store.data.sets.filter(s => s.folder === f.id), { folder: f }); }
  if (id.startsWith('m-')) { const sets = id.slice(2).split('-').map(realSet).filter(Boolean); return sets.length ? combine(id, sets.map(s => s.title).join(' + '), sets) : undefined; }
}
function combine(id, title, sets, extra = {}) {
  const owner = new Map(); const cards = [];
  for (const s of sets) for (const c of s.cards) { owner.set(c, s); cards.push(c); }
  const common = k => (sets.length && sets.every(s => s[k] === sets[0][k]) ? sets[0][k] : '');
  const v = { id, title, desc: '', virtual: true, sets, owner, cards, langA: common('langA'), langB: common('langB'), ...extra };
  const dirs = Store.data.ui.dirs ||= {};
  Object.defineProperty(v, 'dir', { get: () => dirs[id] || (extra.hardOnly ? 'mix' : common('dir') || 'a'), set: d => { dirs[id] = d; } });
  return v;
}
const homeSet = (set, card) => (set.virtual ? set.owner.get(card) : set);
const hash = str => { let h = 7; for (const ch of String(str)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const bestKey = (mode, set) => `${mode}:${set.id.length > 40 ? 'm' + hash(set.id).toString(36) : set.id}`;

// p.a = Lernstand "Begriff zeigen, Definition antworten", p.b = umgekehrt; h = letzte Antworten (1 richtig, 0 falsch)
const newProg = () => ({ learn: 0, srs: null, h: '' });
function makeCard(a, b, note = '') {
  return { id: uid(), a: String(a ?? '').trim(), b: String(b ?? '').trim(), note: String(note ?? '').trim(), star: false, img: '', pin: null, p: { a: newProg(), b: newProg() } };
}
// Fremde Daten (Backup-Import, alte Version): nur bekannte Felder mit sauberen Werten übernehmen – sonst ließe sich HTML/Code einschleusen
const cleanId = v => String(v ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 40) || uid();
const cleanRef = v => String(v ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 40);
const cleanNum = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
const cleanDate = v => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
function cleanSrs(s) {
  if (!s || typeof s !== 'object') return null;
  const r = { reps: cleanNum(s.reps), ivl: cleanNum(s.ivl), ease: cleanNum(s.ease, 2.5), lapses: cleanNum(s.lapses), due: cleanNum(s.due) };
  r.last = cleanNum(s.last) || (r.ivl ? startOfDay(r.due) - r.ivl * DAY : r.due - 10 * 60e3);
  return r;
}
const cleanProg = p => ({ learn: Math.min(2, Math.max(0, p?.learn | 0)), srs: cleanSrs(p?.srs), h: String(p?.h ?? '').replace(/[^01]/g, '').slice(-6) });
function cleanCard(c, dir = 'a') {
  const p = c?.p && typeof c.p === 'object'
    ? { a: cleanProg(c.p.a), b: cleanProg(c.p.b) }
    // Version 1 kannte nur einen Stand: er gehört zur eingestellten Richtung des Sets
    : { a: dir !== 'b' ? cleanProg(c) : newProg(), b: dir !== 'a' ? cleanProg(c) : newProg() };
  const pin = c?.pin && Number.isFinite(+c.pin.x) && Number.isFinite(+c.pin.y) ? { x: Math.min(1, Math.max(0, +c.pin.x)), y: Math.min(1, Math.max(0, +c.pin.y)) } : null;
  const img = cleanRef(c?.img);
  return { ...makeCard(c?.a, c?.b, String(c?.note ?? '').slice(0, 2000)), id: cleanId(c?.id), star: !!c?.star, img, pin: img ? pin : null, p };
}
function cleanSet(s) {
  const dir = Object.hasOwn(DIRS, String(s?.dir)) ? s.dir : 'a';
  return { id: cleanId(s?.id), title: String(s?.title ?? '').slice(0, 300), desc: String(s?.desc ?? '').slice(0, 2000),
    langA: String(s?.langA ?? '').slice(0, 20), langB: String(s?.langB ?? '').slice(0, 20), dir, folder: cleanRef(s?.folder), exam: cleanDate(s?.exam),
    created: cleanNum(s?.created, Date.now()), updated: cleanNum(s?.updated, Date.now()), used: cleanNum(s?.used),
    cards: (Array.isArray(s?.cards) ? s.cards : []).map(c => cleanCard(c, dir)) };
}
const cleanFolder = f => ({ id: cleanId(f?.id), name: String(f?.name ?? '').slice(0, 100) || 'Ordner', exam: cleanDate(f?.exam) });
const cleanCounts = o => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => /^[\w:-]{1,60}$/.test(k) && Number.isFinite(+v)).map(([k, v]) => [k, +v]));
function sampleSet() {
  const words = [
    ['the decision', 'die Entscheidung'], ['to improve', 'verbessern'], ['reliable', 'zuverlässig'], ['the knowledge', 'das Wissen'],
    ['to achieve', 'erreichen'], ['the advantage', 'der Vorteil'], ['however', 'jedoch'], ['to suggest', 'vorschlagen'],
    ['the environment', 'die Umwelt'], ['sufficient', 'ausreichend'], ['to avoid', 'vermeiden'], ['the requirement', 'die Anforderung'],
  ];
  return { id: uid(), title: 'Beispiel: Englisch Grundwortschatz', desc: 'Zum Ausprobieren – kann gelöscht werden.', langA: 'en-GB', langB: 'de-DE', dir: 'a', folder: '', exam: '', created: Date.now(), updated: Date.now(), cards: words.map(w => makeCard(...w)) };
}

function logAnswer() {
  const k = today(); const d = Store.data.stats.days;
  d[k] = (d[k] || 0) + 1;
}
function streak() {
  const d = Store.data.stats.days; let n = 0;
  let t = startOfDay(Date.now()) + 12 * 3600e3;
  if (!d[dateKey(t)]) t -= DAY;
  while (d[dateKey(t)]) { n++; t -= DAY; }
  return n;
}

/* ---------- Sprachausgabe (offline über Systemstimmen) ---------- */
const TTS = {
  voices: [],
  ok: 'speechSynthesis' in window,
  init() {
    if (!this.ok) return;
    const load = () => { this.voices = speechSynthesis.getVoices(); };
    load(); speechSynthesis.onvoiceschanged = load;
  },
  voiceFor(lang) {
    if (!lang) return null;
    const l = lang.toLowerCase(), base = l.split('-')[0];
    const norm = v => v.lang.replace('_', '-').toLowerCase();
    const cands = this.voices.filter(v => norm(v) === l).concat(this.voices.filter(v => norm(v).split('-')[0] === base));
    return cands.find(v => v.localService) || cands[0] || null;
  },
  speak(text, lang) {
    if (!this.ok || !text || !lang || lang === 'la') return false;
    speechSynthesis.cancel();
    speechSynthesis.speak(this.make(String(text).replace(/\([^)]*\)/g, ''), lang)); return true;
  },
  make(text, lang) {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang; const v = this.voiceFor(lang); if (v) u.voice = v;
    u.rate = S().ttsRate; return u;
  },
};
const sayBtn = (text, lang) => (TTS.ok && lang && lang !== 'la') ? `<button type="button" class="icon-btn" data-say="${esc(text)}" data-lang="${esc(lang)}" title="Vorlesen" aria-label="Vorlesen">🔊</button>` : '';
document.addEventListener('click', e => {
  const b = e.target.closest('[data-say]');
  if (b) { e.stopPropagation(); TTS.speak(b.dataset.say, b.dataset.lang); }
}, true);

/* ---------- Antworten prüfen ---------- */
const clean = s => String(s ?? '').toLowerCase().normalize('NFC').replace(/[.!?¡¿"„“”«»‚‘’'`´…:]/g, '').replace(/\s+/g, ' ').trim();
const fold = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/æ/g, 'ae').replace(/œ/g, 'oe').replace(/ø/g, 'o').replace(/ł/g, 'l');
function variants(correct) {
  const out = new Set();
  const add = s => { const c = clean(s); if (c) out.add(c); };
  for (const a of [correct, ...String(correct).split(/[,;/|]/)]) {
    add(a.replace(/[()[\]]/g, ''));
    add(a.replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));
  }
  return [...out];
}
// Editierabstand; vertauschte Nachbarbuchstaben zählen als ein Fehler
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m || !n) return m || n;
  let before = null, prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], before[j - 2] + 1);
    }
    before = prev; prev = cur;
  }
  return prev[n];
}
// Artikel tragen das Genus: "das Vorteil" ist kein Tippfehler von "der Vorteil"
const ARTICLES = {
  de: 'der die das den dem des ein eine einen einem einer eines', en: 'a an the', fr: 'le la les un une des du', es: 'el la los las un una unos unas',
  it: 'il lo la i gli le un uno una', pt: 'o a os as um uma uns umas', nl: 'de het een', sv: 'en ett', da: 'en et', nb: 'en ei et', el: 'ο η το οι τα ενας μια ενα', hu: 'a az egy', ro: 'un o',
};
const ART_ALL = new Set(['de', 'en', 'fr', 'es', 'it'].flatMap(l => ARTICLES[l].split(' ')));
const ART_SETS = Object.fromEntries(Object.entries(ARTICLES).map(([l, v]) => [l, new Set(v.split(' '))]));
function articleSeq(text, lang) {
  const set = lang ? ART_SETS[lang.split('-')[0]] : ART_ALL;
  return set ? text.split(/[ ,;/|]+/).filter(w => set.has(w)).join(' ') : '';
}
// lang = Sprache der Antwort, others = Antworten der übrigen Karten (eine andere Vokabel ist kein Tippfehler)
function grade(input, correct, lang = '', others = null) {
  const u = clean(input);
  if (!u) return { ok: false, kind: 'empty' };
  const vs = variants(correct);
  if (vs.includes(u)) return { ok: true, kind: 'exact' };
  const parts = u.split(/[,;/|]/).map(p => p.trim()).filter(Boolean);
  if (parts.length > 1 && parts.every(p => vs.includes(p))) return { ok: true, kind: 'exact' };
  const fu = fold(u), au = articleSeq(fu, lang);
  let near = null, article = false;
  for (const v of vs) {
    const fv = fold(v), av = articleSeq(fv, lang);
    const strip = (t, seq) => (seq ? t.split(' ').filter(w => !seq.split(' ').includes(w)).join(' ') : t);
    const su = strip(fu, au), sv = strip(fv, av);
    const tol = !S().typos || sv.length < 4 ? 0 : sv.length < 8 ? 1 : 2;
    if (lev(su, sv) > tol) continue;
    if (au !== av) { article = true; continue; }
    near = fu === fv ? 'accent' : near || 'typo';
  }
  if (near && others && others().some(o => variants(o).includes(u))) return { ok: false, kind: 'wrong' };
  if (near) return { ok: true, kind: near };
  return { ok: false, kind: article ? 'article' : 'wrong' };
}
const check = (q, input) => grade(input, q.answer, q.al, q.others);
const gradeNote = { accent: 'Richtig – achte auf Akzente/Umlaute.', typo: 'Richtig – mit kleinem Tippfehler.' };

/* ---------- Abfragerichtung ---------- */
const DIRS = { a: 'Begriff → Definition', b: 'Definition → Begriff', mix: 'Beide Richtungen' };
// set.dir: 'a' = Begriff wird gezeigt, Antwort ist Definition; 'b' = umgekehrt; 'mix' = beide
const other = d => (d === 'a' ? 'b' : 'a');
// Eine Richtung geht nur, wenn die Antwort Text ist; ein Bild gehört immer zur Definitionsseite
const usable = (c, d) => !!(d === 'a' ? c.a.trim() && c.b.trim() : c.a.trim() && (c.b.trim() || c.img));
function dirsOf(set, card) {
  const want = set.dir === 'mix' ? ['a', 'b'] : [set.dir || 'a'];
  const ok = want.filter(d => usable(card, d));
  return ok.length ? ok : usable(card, other(want[0])) ? [other(want[0])] : [];
}
function qa(set, card, d) {
  const h = homeSet(set, card); const side = other(d);
  return {
    d, card, prompt: card[d], answer: card[side], pl: d === 'a' ? h.langA : h.langB, al: d === 'a' ? h.langB : h.langA,
    pside: sideName(h, d), aside: sideName(h, side), pImg: d === 'b' && !!card.img, aImg: d === 'a' && !!card.img,
    others: () => h.cards.filter(c => c !== card).map(c => c[side]),
  };
}
function sideName(set, side) {
  const l = side === 'a' ? set.langA : set.langB;
  return langName(l) && l !== '' ? langName(l).replace(/ \(.*\)/, '') : (side === 'a' ? 'Begriff' : 'Definition');
}
function dirSelect(set) {
  return `<select data-dir title="Abfragerichtung">${Object.entries(DIRS).map(([k, v]) => {
    const label = k === 'a' ? `${sideName(set, 'a')} → ${sideName(set, 'b')}` : k === 'b' ? `${sideName(set, 'b')} → ${sideName(set, 'a')}` : v;
    return `<option value="${k}" ${set.dir === k ? 'selected' : ''}>${esc(label)}</option>`;
  }).join('')}</select>`;
}
function bindDir(set) {
  const sel = $('[data-dir]', app);
  if (sel) sel.onchange = () => { set.dir = sel.value; Store.save(); route(); };
}
function distractors(set, card, d, n = 3) {
  const side = other(d), lang = side === 'a' ? 'langA' : 'langB'; const h = homeSet(set, card);
  const right = clean(card[side]); const seen = new Set([right]); const out = [];
  // Karten zum selben Bild sind die besten Ablenker, danach das eigene Set, danach Sets derselben Sprache
  const own = shuffle(h.cards), pool = [...own.filter(c => card.img && c.img === card.img), ...own, ...shuffle(set.cards.filter(c => homeSet(set, c) !== h && homeSet(set, c)[lang] === h[lang]))];
  for (const c of pool) {
    const v = c[side]; const cv = clean(v);
    if (c === card || !cv || seen.has(cv)) continue;
    seen.add(cv); out.push(v); if (out.length >= n) break;
  }
  return out;
}

/* ---------- Auswahl der Karten (Einheit = Karte + Richtung) ---------- */
const isHard = p => (p.h.match(/0/g) || []).length >= 2;
function record(card, d, ok) { const p = card.p[d]; p.h = (p.h + (ok ? '1' : '0')).slice(-6); logAnswer(); }
const allUnits = set => set.cards.flatMap(card => dirsOf(set, card).map(d => ({ card, d })));
const FILTERS = { all: () => true, star: u => u.card.star, hard: u => isHard(u.card.p[u.d]) };
function filterOf(set, key, units = allUnits(set)) {
  if (set.hardOnly) return 'hard';
  const f = Store.data.ui[key + 'Filter'];
  return Object.hasOwn(FILTERS, String(f)) && units.some(FILTERS[f]) ? f : 'all';
}
// both = bei "Beide Richtungen" jede Karte zweimal; sonst je Karte eine zufällige Richtung
function unitsOf(set, key, both = false) {
  const all = allUnits(set); const u = all.filter(FILTERS[filterOf(set, key, all)]);
  if (both) return u;
  const by = new Map();
  for (const x of u) { if (!by.has(x.card)) by.set(x.card, []); by.get(x.card).push(x); }
  return [...by.values()].map(pick);
}

/* ---------- Spaced Repetition (vereinfachtes SM-2) ---------- */
function schedule(p, g, now = Date.now()) {
  const s = { reps: 0, ivl: 0, ease: 2.5, lapses: 0, due: 0, ...(p.srs || {}), last: now };
  if (g === 1) {
    if (s.reps > 0) s.lapses++;
    s.reps = 0; s.ivl = 0; s.ease = Math.max(1.3, s.ease - 0.2); s.due = now + 10 * 60e3;
  } else {
    if (s.reps === 0) s.ivl = g === 4 ? 4 : 1;
    else if (s.reps === 1) s.ivl = g === 2 ? 2 : g === 3 ? 3 : 6;
    else s.ivl = Math.max(s.ivl + 1, Math.round(s.ivl * (g === 2 ? 1.2 : g === 3 ? s.ease : s.ease * 1.3)));
    if (g === 2) s.ease = Math.max(1.3, s.ease - 0.15);
    if (g === 4) s.ease += 0.15;
    s.reps++; s.due = startOfDay(now) + s.ivl * DAY + 3 * 3600e3;
  }
  return s;
}
function fmtIvl(s, now = Date.now()) {
  const ms = s.due - now;
  if (ms < 3600e3) return `${Math.max(1, Math.round(ms / 60e3))} Min`;
  const d = s.ivl;
  if (d < 31) return d === 1 ? '1 Tag' : `${d} Tage`;
  if (d < 365) return `${Math.round(d / 30)} Mon`;
  return `${(d / 365).toFixed(1).replace('.', ',')} J`;
}
/* Prüfungsdatum: liegt als Schicht über dem Zeitplan. Nichts am Intervall wird geändert –
   Karten, die erst nach der Prüfung dran wären, kommen in den letzten drei Tagen davor noch einmal. */
const parseDay = k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const addDays = (t, n) => { const d = new Date(t); d.setDate(d.getDate() + n); return d.getTime(); };
const daysTo = k => Math.round((parseDay(k) - startOfDay(Date.now())) / DAY);
function examOf(set) {
  const list = [set.exam, set.folder && getFolder(set.folder)?.exam].filter(k => k && daysTo(k) >= 0).sort();
  return list[0] || '';
}
function effDue(set, card, srs) {
  const ex = examOf(set); if (!ex) return srs.due;
  const day = parseDay(ex); if (srs.due < day) return srs.due;
  const cap = addDays(day, -1 - hash(card.id) % 3);
  return startOfDay(srs.last) >= cap ? srs.due : cap;
}
const realSets = sets => sets.flatMap(s => (s.virtual ? s.sets : [s]));
function dueItems(sets) {
  const now = Date.now(); const out = [];
  for (const set of realSets(sets)) for (const card of set.cards) for (const d of ['a', 'b']) {
    const srs = card.p[d].srs; if (srs && usable(card, d) && effDue(set, card, srs) <= now) out.push({ set, card, d });
  }
  return out;
}
const introCount = set => Store.data.stats.newIntro[today() + ':' + set.id] || 0;
const freshUnits = set => allUnits(set).filter(u => !u.card.p[u.d].srs);
// Neue Karten bis zwei Tage vor der Prüfung gleichmäßig verteilen
function examQuota(set) {
  const left = freshUnits(set).length, done = introCount(set), days = daysTo(examOf(set));
  const spread = Math.max(1, days >= 5 ? days - 2 : days);
  return Math.max(0, Math.ceil((left + done) / spread) - done);
}
// Was heute neu dazukommt: Prüfungs-Sets nach Plan, alle anderen nach Tageslimit
function freshToday(sets) {
  const planned = [], rest = []; const start = startOfDay(Date.now());
  for (const set of realSets(sets)) {
    const ex = examOf(set); const seen = new Set();
    const list = freshUnits(set).filter(({ card, d }) => {
      if (ex && daysTo(ex) <= 2) return true;
      // Gegenrichtung derselben Karte nicht am selben Tag neu einführen
      if (seen.has(card) || card.p[other(d)].srs?.last >= start) return false;
      seen.add(card); return true;
    }).map(u => ({ set, ...u }));
    if (ex) planned.push(...list.slice(0, examQuota(set))); else rest.push(...list);
  }
  const lim = newLeft();
  return { items: planned.concat(rest.slice(0, lim)), waiting: Math.max(0, rest.length - lim) };
}
function newLeft() { return Math.max(0, S().newPerDay - (Store.data.stats.newIntro[today()] || 0)); }
function introduce(set, viaLearn = false) {
  const n = Store.data.stats.newIntro, k = today();
  n[k + ':' + set.id] = (n[k + ':' + set.id] || 0) + 1;
  if (!viaLearn && !examOf(set)) n[k] = (n[k] || 0) + 1;
}
function updateBadge() {
  const b = $('#dueBadge'); if (!b || !Store.data) return;
  const n = dueItems(Store.data.sets).length + freshToday(Store.data.sets).items.length;
  b.hidden = !n; b.textContent = n;
}
// Karte gilt nach "Lernen" als bekannt → in die Langzeitwiederholung übernehmen
function graduate(set, { card, d }) {
  const p = card.p[d]; if (p.srs) return;
  introduce(homeSet(set, card), true); p.srs = schedule(p, 3);
}

/* ---------- Bilder (IndexedDB, eigener Name: die Herkunft teilt sich die App mit Notizwerk) ---------- */
const Img = {
  urls: new Map(), dbp: null,
  db() {
    return this.dbp ||= new Promise((res, rej) => {
      const r = indexedDB.open('vokabelblitz-bilder', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('img', { keyPath: 'id' });
      r.onsuccess = () => res(r.result); r.onerror = () => { this.dbp = null; rej(r.error); };
    });
  },
  async run(mode, fn) {
    const db = await this.db();
    return new Promise((res, rej) => { const tx = db.transaction('img', mode); const r = fn(tx.objectStore('img')); tx.oncomplete = () => res(r?.result); tx.onerror = tx.onabort = () => rej(tx.error); });
  },
  put(id, blob) { return this.run('readwrite', st => st.put({ id, blob, t: Date.now() })); },
  async url(id) {
    if (!this.urls.has(id)) { const r = await this.run('readonly', st => st.get(id)); if (!r) return null; this.urls.set(id, URL.createObjectURL(r.blob)); }
    return this.urls.get(id);
  },
  // Foto verkleinern und als JPEG ablegen
  async add(file) {
    const src = URL.createObjectURL(file);
    try {
      const im = new Image(); im.src = src; await im.decode();
      const f = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight));
      const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(im.naturalWidth * f)); cv.height = Math.max(1, Math.round(im.naturalHeight * f));
      const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(im, 0, 0, cv.width, cv.height);
      const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', .84)); if (!blob) throw new Error('Bild nicht lesbar');
      const id = uid(); await this.put(id, blob); return id;
    } finally { URL.revokeObjectURL(src); }
  },
  choose() {
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*';
      i.onchange = async () => {
        try { res(i.files[0] ? await this.add(i.files[0]) : null); }
        catch (e) { toast('Bild konnte nicht gespeichert werden', 4000); res(null); }
      };
      i.oncancel = () => res(null); i.click();
    });
  },
  // nicht mehr verwendete Bilder entfernen (erst nach einem Tag, damit offene Entwürfe sicher sind)
  async tidy() {
    const used = new Set(Store.data.sets.flatMap(s => s.cards.map(c => c.img)));
    const all = await this.run('readonly', st => st.getAll());
    const old = all.filter(r => !used.has(r.id) && Date.now() - r.t > DAY);
    if (old.length) await this.run('readwrite', st => { old.forEach(r => st.delete(r.id)); });
  },
};
const hydrate = () => $$('img[data-img]').forEach(async im => {
  const id = im.dataset.img; im.removeAttribute('data-img');
  let u = null; try { u = await Img.url(id); } catch (e) { /* kein Speicher */ }
  if (u) im.src = u; else im.replaceWith(Object.assign(document.createElement('span'), { className: 'muted small', textContent: '🖼 Bild fehlt auf diesem Gerät' }));
});
new MutationObserver(hydrate).observe(document.body, { childList: true, subtree: true });
const pinStyle = p => `left:${(p.x * 100).toFixed(2)}%;top:${(p.y * 100).toFixed(2)}%`;
// Bild einer Karte; bei Beschriftungen ist die gefragte Stelle hervorgehoben, die übrigen sind blass
function picHtml(card, set, cls = '') {
  if (!card.img) return '';
  const rest = card.pin && set ? homeSet(set, card).cards.filter(c => c !== card && c.img === card.img && c.pin) : [];
  return `<div class="pic ${cls}"><span><img data-img="${esc(card.img)}" alt="">${rest.map(c => `<i class="dot" style="${pinStyle(c.pin)}"></i>`).join('')}${card.pin ? `<i class="dot hot" style="${pinStyle(card.pin)}"></i>` : ''}</span></div>`;
}
const promptText = q => q.prompt.trim() || (q.card.pin ? 'Wie heißt die markierte Stelle?' : 'Was siehst du auf dem Bild?');
const promptHtml = (q, set) => `${q.pImg ? picHtml(q.card, set) : ''}<div class="prompt"><span class="txt">${esc(promptText(q))}</span>${q.prompt ? sayBtn(q.prompt, q.pl) : ''}</div>`;
const answerExtra = (q, set) => `${q.aImg ? picHtml(q.card, set, 'small') : ''}${q.card.note ? `<div class="note">💡 ${esc(q.card.note)}</div>` : ''}`;
// Tipp: Notiz ohne die Lösung, sonst Anfangsbuchstabe und Länge
function hintText(q) {
  const words = [...new Set(variants(q.answer).flatMap(v => v.split(' ')))].filter(w => w.length > 2 && !ART_ALL.has(w));
  const first = q.answer.replace(/\([^)]*\)/g, '').trim() || q.answer;
  const letters = first.split(' ').map(w => w[0] + '·'.repeat(Math.max(0, w.length - 1))).join(' ');
  if (!q.card.note) return letters;
  return `${q.card.note.split(/(\s+)/).map(w => (words.some(x => clean(w).includes(x)) ? '…' : w)).join('')}  (${letters})`;
}

/* ---------- Router ---------- */
let keyHandler = null; let timers = []; let cleanupFns = [];
const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); return t; };
document.addEventListener('keydown', e => {
  if (!keyHandler || e.metaKey || e.ctrlKey || e.altKey) return;
  keyHandler(e);
});
const typing = e => /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);

function route() {
  timers.forEach(clearTimeout); timers = [];
  cleanupFns.forEach(f => f()); cleanupFns = [];
  keyHandler = null; app.onclick = null; app.oninput = null; app.onchange = null; app.onsubmit = null;
  if (TTS.ok) speechSynthesis.cancel();
  const [view, id, sub] = (location.hash.slice(2) || '').split('/');
  const set = id ? getSet(id) : null;
  window.scrollTo(0, 0);
  if (['set', 'flash', 'learn', 'test', 'match', 'spell', 'blitz', 'listen', 'label'].includes(view) && !set) { location.hash = '#/'; return; }
  switch (view) {
    case 'set': return viewSet(set);
    case 'edit': return viewEdit(id === 'new' ? null : realSet(id));
    case 'flash': return viewFlash(set);
    case 'learn': return viewLearn(set);
    case 'test': return viewTest(set);
    case 'match': return viewMatch(set);
    case 'spell': return viewSpell(set);
    case 'blitz': return viewBlitz(set);
    case 'listen': return viewListen(set);
    case 'label': return viewLabel(set);
    case 'review': return viewReview(id ? getSet(id) : null);
    case 'settings': return viewSettings();
    default: return viewHome();
  }
}
window.addEventListener('hashchange', route);

// Anderer Tab hat gespeichert: Daten sofort übernehmen, Übersichten neu zeichnen, laufende Übungen und Eingaben nicht stören
let refreshing = false, stale = false;
function refresh() {
  if (!stale || document.hidden) return;
  const view = location.hash.slice(2).split('/')[0], a = document.activeElement;
  if (!['', 'set', 'settings'].includes(view)) { stale = false; return; }
  if ($('dialog[open]') || $('[data-selbar]:not([hidden])', app) || $('[data-search]', app)?.value || (app.contains(a) && a.matches('input,select,textarea'))) return;
  stale = false; const y = window.scrollY;
  refreshing = true; try { route(); } finally { refreshing = false; }
  window.scrollTo(0, y);
}
function refreshSoon() { stale = true; clearTimeout(refreshSoon.t); refreshSoon.t = setTimeout(refresh, 150); }
function checkOtherTabs() { if (Store.sync()) { updateBadge(); refreshSoon(); } else refresh(); }
window.addEventListener('storage', e => { if (e.key === null || e.key === Store.key) checkOtherTabs(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkOtherTabs(); });
window.addEventListener('pageshow', e => { if (e.persisted) checkOtherTabs(); });
app.addEventListener('focusout', () => { if (stale) refreshSoon(); });

/* ---------- Startseite ---------- */
function setStats(set, d = null) {
  const u = d ? set.cards.filter(c => usable(c, d)).map(card => ({ card, d })) : allUnits(set); const n = u.length;
  const lv = x => x.card.p[x.d].learn;
  return { n, m: u.filter(x => lv(x) >= 2).length, f: u.filter(x => lv(x) === 1).length };
}
function bar(set, d = null) {
  const { n, m, f } = setStats(set, d);
  return `<div class="bar" title="${m} gemeistert, ${f} vertraut"><i class="m" style="width:${n ? m / n * 100 : 0}%"></i><i class="f" style="width:${n ? f / n * 100 : 0}%"></i></div>`;
}
const lvlDot = l => `<span class="lvl ${l >= 2 ? 'l2' : l === 1 ? 'l1' : ''}"></span>`;
const cardLevel = (set, c) => Math.min(...dirsOf(set, c).map(d => c.p[d].learn), 2) * (dirsOf(set, c).length ? 1 : 0);
const fmtDay = k => new Date(parseDay(k)).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'long' });
const inDays = n => (n === 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`);
function setCard(s) {
  const due = dueItems([s]).length;
  return `<a class="set-card" href="#/set/${esc(s.id)}" data-id="${esc(s.id)}" data-title="${esc(s.title.toLowerCase())}" data-folder="${esc(s.folder && getFolder(s.folder) ? s.folder : '')}">
    <h3>${esc(s.title)}</h3>
    <p class="muted small" style="margin:0 0 10px">${plural(s.cards.length, 'Karte', 'Karten')}${due ? ` · <b style="color:var(--bad)">${due} fällig</b>` : ''}${examOf(s) ? ` · 📅 ${inDays(daysTo(examOf(s)))}` : ''}</p>
    ${bar(s)}</a>`;
}
function viewHome() {
  const sets = Store.data.sets.slice().sort((a, b) => (b.used || b.updated) - (a.used || a.updated));
  const folders = Store.data.folders.slice().sort((a, b) => a.name.localeCompare(b.name, 'de'));
  const due = dueItems(sets).length, nNew = freshToday(sets).items.length;
  const total = sets.reduce((n, s) => n + s.cards.length, 0);
  const hard = unitsOf(getSet('hard'), '').length;
  const exams = [...folders.filter(f => f.exam).map(f => ({ k: f.exam, t: f.name, id: 'f-' + f.id })), ...sets.filter(s => s.exam).map(s => ({ k: s.exam, t: s.title, id: s.id }))]
    .filter(x => daysTo(x.k) >= 0).sort((a, b) => a.k.localeCompare(b.k));
  app.innerHTML = `
    <div class="hero">
      <div class="stat"><b>${streak()} 🔥</b><span>Tage in Folge</span></div>
      <div class="stat"><b>${Store.data.stats.days[today()] || 0}</b><span>Antworten heute</span></div>
      <div class="stat"><b>${total}</b><span>Karten gesamt</span></div>
    </div>
    ${due + nNew ? `<div class="review-cta"><p><b>${[due ? `${plural(due, 'Karte', 'Karten')} fällig` : '', nNew ? `${nNew} neue ${nNew === 1 ? 'Karte' : 'Karten'}` : ''].filter(Boolean).join(' · ')}</b><br><span class="small">Langzeitwiederholung über alle Sets</span></p><a class="btn" href="#/review">Jetzt wiederholen</a></div>` : ''}
    ${exams.map(x => { const st = setStats(getSet(x.id)); return `<a class="line" href="#/set/${esc(x.id)}"><span>📅</span><span><b>${esc(x.t)}</b> · Prüfung ${inDays(daysTo(x.k))}</span><span class="muted small">${st.m} von ${st.n} gemeistert</span></a>`; }).join('')}
    ${hard ? `<a class="line" href="#/set/hard"><span>🔁</span><span><b>Schwierige Wörter</b></span><span class="muted small">${hard} zum Üben</span></a>` : ''}
    <div class="row" style="margin:18px 0 12px">
      <h1 style="margin:0">Deine Sets</h1><span class="spacer"></span>
      ${sets.length ? '<button class="btn" data-act="select">Auswählen</button>' : ''}
      <a class="btn primary" href="#/edit/new">+ Neues Set</a>
    </div>
    ${sets.length > 5 ? `<input class="search" type="search" placeholder="Sets durchsuchen…" data-search style="margin-bottom:12px">` : ''}
    ${folders.length ? `<div class="set-list" data-folders style="margin-bottom:12px">${folders.map(f => { const n = sets.filter(s => s.folder === f.id).length; return `<a class="set-card folder" href="#/set/f-${esc(f.id)}"><h3>📁 ${esc(f.name)}</h3><p class="muted small" style="margin:0">${plural(n, 'Set', 'Sets')}</p></a>`; }).join('')}</div>` : ''}
    <div class="set-list" data-sets>${sets.map(setCard).join('') || `<p class="muted">Noch keine Sets. Lege eines an oder importiere deine Quizlet-Vokabeln.</p>`}</div>
    <div class="selbar" data-selbar hidden><b data-seln></b><span class="spacer"></span>
      <button class="btn small" data-act="together">Zusammen lernen</button><button class="btn small" data-act="folder">In Ordner …</button><button class="btn small ghost" data-act="cancel">Fertig</button></div>
    <p class="muted small" style="margin-top:28px">Alles wird nur auf diesem Gerät gespeichert. Mach ab und zu ein Backup unter ⚙︎ Einstellungen.</p>`;
  const search = $('[data-search]', app); let selecting = false; const sel = new Set();
  const apply = () => {
    const q = (search?.value || '').toLowerCase().trim();
    $$('[data-sets] .set-card', app).forEach(c => { c.hidden = q ? !c.dataset.title.includes(q) : !selecting && !!c.dataset.folder; c.classList.toggle('picked', sel.has(c.dataset.id)); });
    const fo = $('[data-folders]', app); if (fo) fo.hidden = !!q || selecting;
    $('[data-selbar]', app).hidden = !selecting;
    $('[data-seln]', app).textContent = sel.size ? plural(sel.size, 'Set gewählt', 'Sets gewählt') : 'Tippe Sets an';
    $$('[data-selbar] [data-act=together],[data-selbar] [data-act=folder]', app).forEach(b => { b.disabled = !sel.size; });
  };
  if (search) search.oninput = apply;
  app.onclick = e => {
    const c = e.target.closest('[data-sets] .set-card');
    if (selecting && c) { e.preventDefault(); const id = c.dataset.id; if (!sel.delete(id)) sel.add(id); return apply(); }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'select' || act === 'cancel') { selecting = act === 'select'; sel.clear(); apply(); }
    if (act === 'together') location.hash = `#/set/${sel.size === 1 ? [...sel][0] : 'm-' + [...sel].sort().join('-')}`;
    if (act === 'folder') folderDialog([...sel]);
  };
  apply();
  keyHandler = e => { if (e.key === 'n' && !typing(e)) location.hash = '#/edit/new'; };
}
// Dialog: Sets in einen vorhandenen oder neuen Ordner legen
function folderDialog(ids) {
  const dlg = document.createElement('dialog'); dlg.className = 'dlg';
  dlg.innerHTML = `<h2 style="margin-top:0">In Ordner legen</h2><div class="stack">
    ${Store.data.folders.map(f => `<button class="btn wide" data-f="${esc(f.id)}">📁 ${esc(f.name)}</button>`).join('')}
    <form class="answer-row" data-new><input class="input" maxlength="100" placeholder="Neuer Ordner, z. B. Klausur 1" aria-label="Name des neuen Ordners"><button class="btn primary">Anlegen</button></form>
    <div class="row"><button class="btn ghost small" data-f="">Aus Ordner nehmen</button><span class="spacer"></span><button class="btn ghost small" data-close>Abbrechen</button></div></div>`;
  const put = f => { ids.map(realSet).forEach(s => { if (s) s.folder = f; }); Store.save(); dlg.close(); route(); };
  dlg.onclick = e => { const b = e.target.closest('[data-f]'); if (b) put(b.dataset.f); if (e.target.closest('[data-close]')) dlg.close(); };
  $('[data-new]', dlg).onsubmit = e => {
    e.preventDefault(); const name = $('input', dlg).value.trim(); if (!name) return;
    const f = cleanFolder({ name }); Store.data.folders.push(f); put(f.id);
  };
  dlg.onclose = () => dlg.remove(); cleanupFns.push(() => dlg.remove());
  document.body.appendChild(dlg); dlg.showModal();
}

/* ---------- Set-Übersicht (auch für Ordner und Auswahl) ---------- */
function viewSet(set) {
  const { n, m, f } = setStats(set); const due = dueItems([set]).length, id = esc(set.id);
  const hard = allUnits(set).filter(FILTERS.hard).length, broken = set.cards.filter(c => !dirsOf(set, c).length).length;
  const holder = set.folder && set.virtual ? set.folder : set.virtual ? null : set; // wo das Prüfungsdatum gespeichert wird
  const ex = set.virtual ? (holder?.exam && daysTo(holder.exam) >= 0 ? holder.exam : '') : examOf(set);
  const modes = [
    ['flash', '🃏', 'Karteikarten', 'Umdrehen & sortieren'], ['learn', '🎯', 'Lernen', 'Adaptiv bis alles sitzt'],
    ...(set.hardOnly ? [] : [['review', '🧠', 'Langzeit', due ? `${due} fällig` : 'Spaced Repetition']]),
    ['test', '📝', 'Test', 'Prüfung simulieren'], ['match', '🧩', 'Zuordnen', 'Auf Zeit kombinieren'], ['blitz', '⚡', 'Blitzrunde', '60 Sekunden richtig/falsch'],
    ['listen', '🔈', 'Hörmodus', 'Freihändig anhören'], ['spell', '🎧', 'Diktat', 'Hören & schreiben'],
    ...(set.cards.some(c => c.pin) ? [['label', '📍', 'Beschriften', 'Stellen im Bild finden']] : []),
  ];
  const dirRow = d => { const st = setStats(set, d); return st.n ? `<div class="dirrow"><span>${esc(sideName(set, d))} → ${esc(sideName(set, other(d)))}</span>${bar(set, d)}<span class="muted">${st.m}/${st.n}</span></div>` : ''; };
  const plan = () => {
    const left = realSets([set]).reduce((x, s) => x + freshUnits(s).length, 0), neu = realSets([set]).reduce((x, s) => x + (examOf(s) ? Math.min(examQuota(s), freshUnits(s).length) : 0), 0);
    return `Prüfung ${inDays(daysTo(ex))} (${fmtDay(ex)}). Heute: <b>${neu} neue</b> und <b>${due} fällige</b> Karten. ${left ? `Noch ${left} nicht begonnen.` : 'Alle Karten sind begonnen.'} In den letzten drei Tagen kommt jede Karte noch einmal dran.`;
  };
  app.innerHTML = `
    <a href="#/" class="small">← Alle Sets</a>
    <h1>${set.folder && set.virtual ? '📁 ' : ''}${esc(set.title)}</h1>
    ${set.desc ? `<p class="muted" style="margin-top:0">${esc(set.desc)}</p>` : ''}
    <div class="row small muted">${plural(set.cards.length, 'Karte', 'Karten')} · <span><span class="lvl l2"></span>${m} gemeistert</span> · <span><span class="lvl l1"></span>${f} vertraut</span>${hard && !set.hardOnly ? ` · 🔁 ${hard} schwierig` : ''}</div>
    ${set.hardOnly ? '' : `<div class="small" style="margin-top:8px">${dirRow('a')}${dirRow('b')}</div>`}
    ${broken ? `<p class="small" style="color:var(--warn)">${broken === 1 ? '1 Karte wird' : broken + ' Karten werden'} nicht abgefragt, weil eine Seite leer ist.</p>` : ''}
    ${ex ? `<p class="panel small" style="margin:12px 0 0">📅 ${plan()}</p>` : ''}
    ${n && !(set.hardOnly && !hard) ? `<div class="modes">${modes.map(([k, i, t, x]) => `<a class="mode" href="#/${k}/${id}"><span class="ico">${i}</span><b>${t}</b><small>${x}</small></a>`).join('')}</div>`
      : set.hardOnly ? '<p class="panel">Gerade ist nichts schwierig. 🎉</p>'
      : `<p class="panel">Hier ist noch nichts zum Lernen. ${set.virtual ? '' : `<a href="#/edit/${id}">Karten hinzufügen</a>`}</p>`}
    ${holder ? `<div class="row" style="margin-top:14px"><label class="row small" style="gap:8px"><b>📅 Prüfung am</b><input class="input" type="date" data-exam style="width:auto" min="${today()}" value="${esc(holder.exam || '')}"></label>${holder.exam ? '<button class="btn small ghost" data-act="noexam">Datum entfernen</button>' : ''}</div>` : ''}
    <div class="row" style="margin-top:14px">
      ${set.virtual ? '' : `<a class="btn" href="#/edit/${id}">✏️ Bearbeiten</a>
      <button class="btn" data-act="folder">📁 Ordner</button>
      <button class="btn" data-act="export">⤓ Exportieren</button>
      <button class="btn" data-act="dup">Duplizieren</button>
      <span class="spacer"></span>
      <button class="btn ghost danger" data-act="reset">Fortschritt zurücksetzen</button>
      <button class="btn ghost danger" data-act="del">Löschen</button>`}
      ${set.folder && set.virtual ? `<button class="btn" data-act="rename">Umbenennen</button><button class="btn ghost danger" data-act="delfolder">Ordner auflösen</button>` : ''}
    </div>
    ${set.virtual && !set.hardOnly ? `<h2>Sets</h2><div class="set-list">${set.sets.map(setCard).join('') || '<p class="muted">Der Ordner ist leer. Wähle auf der Startseite „Auswählen“, um Sets hineinzulegen.</p>'}</div>` : ''}
    <h2>Karten <span class="muted small">(⭐ = markiert, in den Modi filterbar)</span></h2>
    <ul class="term-list">
      ${(set.hardOnly ? [...new Set(allUnits(set).filter(FILTERS.hard).map(u => u.card))] : set.cards).map(c => `<li>
        <div class="t">${lvlDot(cardLevel(set, c))}${esc(c.a)}</div>
        <div class="d">${esc(c.b)}${picHtml(c, set, 'thumb')}${c.note ? `<div class="muted small">💡 ${esc(c.note)}</div>` : ''}</div>
        <div class="acts row" style="gap:0;flex-wrap:nowrap">
          ${sayBtn(c.a, homeSet(set, c).langA)}
          <button class="icon-btn ${c.star ? 'on' : ''}" data-star="${esc(c.id)}" title="Markieren" aria-label="Markieren">${c.star ? '★' : '☆'}</button>
        </div></li>`).join('')}
    </ul>`;
  app.onchange = e => {
    if (e.target.matches('[data-exam]')) { holder.exam = cleanDate(e.target.value); Store.save(); route(); }
  };
  app.onclick = e => {
    const st = e.target.closest('[data-star]');
    if (st) { const c = set.cards.find(c => c.id === st.dataset.star); c.star = !c.star; Store.save(); st.classList.toggle('on', c.star); st.textContent = c.star ? '★' : '☆'; return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'del' && confirm(`„${set.title}“ wirklich löschen? Das lässt sich nicht rückgängig machen.`)) {
      Store.data.sets = Store.data.sets.filter(s => s !== set); Store.save(); location.hash = '#/';
    }
    if (act === 'reset' && confirm('Lern- und Wiederholungsfortschritt dieses Sets zurücksetzen (beide Richtungen)?')) {
      set.cards.forEach(c => { c.p = { a: newProg(), b: newProg() }; }); Store.save(); route();
    }
    if (act === 'dup') {
      const copy = { ...JSON.parse(JSON.stringify(set)), id: uid(), title: set.title + ' (Kopie)', created: Date.now(), updated: Date.now() };
      copy.cards = copy.cards.map(c => ({ ...makeCard(c.a, c.b, c.note), star: c.star, img: c.img, pin: c.pin }));
      Store.data.sets.push(copy); Store.save(); location.hash = `#/set/${esc(copy.id)}`;
    }
    if (act === 'export') exportSet(set);
    if (act === 'folder') folderDialog([set.id]);
    if (act === 'noexam') { holder.exam = ''; Store.save(); route(); }
    if (act === 'rename') { const v = prompt('Name des Ordners', set.folder.name)?.trim(); if (v) { set.folder.name = v.slice(0, 100); Store.save(); route(); } }
    if (act === 'delfolder' && confirm(`Ordner „${set.title}“ auflösen? Die Sets darin bleiben erhalten.`)) {
      const fid = set.folder.id; Store.data.sets.forEach(s => { if (s.folder === fid) s.folder = ''; });
      Store.data.folders = Store.data.folders.filter(x => x.id !== fid); Store.save(); location.hash = '#/';
    }
  };
  // nicht beim Neuzeichnen, sonst schaukeln sich zwei offene Tabs gegenseitig hoch
  if (!set.virtual && !refreshing) { set.used = Date.now(); Store.save(); }
}
function exportSet(set) {
  const one = t => t.replace(/[\t\n]/g, ' ');
  const txt = set.cards.map(c => [c.a, c.b, ...(c.note ? [c.note] : [])].map(one).join('\t')).join('\n');
  download(`${set.title.replace(/[^\wäöüÄÖÜß -]/g, '').trim() || 'set'}.txt`, txt, 'text/plain');
  navigator.clipboard?.writeText(txt).then(() => toast('Als Text (Tab-getrennt) exportiert und kopiert'), () => toast('Als Text exportiert'));
}
function download(name, content, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- Editor ---------- */
function parseImport(text, termSep, cardSep) {
  text = String(text).replace(/\r\n?/g, '\n');
  const cs = cardSep === 'nl' ? '\n' : cardSep === 'semi' ? ';' : cardSep === 'blank' ? /\n\s*\n/ : cardSep;
  const chunks = text.split(cs).map(s => s.trim()).filter(Boolean);
  let ts = termSep;
  if (ts === 'auto') {
    const sample = chunks.slice(0, 20);
    const has = sep => sample.filter(l => l.includes(sep)).length >= Math.ceil(sample.length * .6);
    ts = has('\t') ? '\t' : has(' - ') ? ' - ' : has(' – ') ? ' – ' : has(' = ') ? ' = ' : has(':') ? ':' : has(',') ? ',' : '\t';
  } else if (ts === 'tab') ts = '\t';
  return chunks.map(ch => {
    const i = ch.indexOf(ts);
    if (i < 0) return [ch, '', ''];
    if (ts === '\t') { const [a, b, ...n] = ch.split('\t').map(x => x.trim()); return [a, b, n.filter(Boolean).join(' · ')]; }
    return [ch.slice(0, i).trim(), ch.slice(i + ts.length).trim(), ''];
  }).filter(([a, b]) => a || b);
}
function viewEdit(set) {
  const isNew = !set;
  const draft = set ? JSON.parse(JSON.stringify(set)) : { id: uid(), title: '', desc: '', langA: '', langB: 'de-DE', dir: 'a', folder: '', exam: '', created: Date.now(), cards: [makeCard('', ''), makeCard('', ''), makeCard('', '')] };
  const start = JSON.stringify(draft); // Stand beim Öffnen, zum Zusammenführen mit späteren Änderungen
  let dirty = false;
  const langOpts = v => LANGS.map(([c, n]) => `<option value="${c}" ${c === v ? 'selected' : ''}>${n}</option>`).join('');
  const rowPic = c => (c.img ? picHtml(c, null, 'thumb') : '');
  const rowHtml = (c, i) => `<div class="edit-row" data-id="${esc(c.id)}">
      <span class="num">${i + 1}</span>
      <textarea class="input" rows="1" data-f="a" placeholder="Begriff" aria-label="Begriff">${esc(c.a)}</textarea>
      <textarea class="input" rows="1" data-f="b" placeholder="Definition" aria-label="Definition">${esc(c.b)}</textarea>
      <div class="extra">
        <textarea class="input" rows="1" data-f="note" placeholder="Beispielsatz oder Eselsbrücke" aria-label="Beispielsatz oder Eselsbrücke" ${c.note ? '' : 'hidden'}>${esc(c.note)}</textarea>
        <div data-pic>${rowPic(c)}</div>
        <div class="row">${c.note ? '' : '<button class="btn ghost small" data-act="note">💡 Notiz</button>'}<button class="btn ghost small" data-act="img">${c.img ? '🖼 Bild ändern' : '🖼 Bild'}</button>${c.img ? '<button class="btn ghost small" data-act="noimg">Bild entfernen</button>' : ''}</div>
      </div>
      <button class="icon-btn del" data-del title="Karte entfernen" aria-label="Karte entfernen">✕</button>
    </div>`;
  app.innerHTML = `
    <a href="${isNew ? '#/' : `#/set/${draft.id}`}" class="small">← Zurück</a>
    <h1>${isNew ? 'Neues Set' : 'Set bearbeiten'}</h1>
    <div class="stack">
      <label class="field"><span>Titel</span><input class="input" data-meta="title" value="${esc(draft.title)}" placeholder="z. B. Französisch Lektion 4"></label>
      <label class="field"><span>Beschreibung (optional)</span><input class="input" data-meta="desc" value="${esc(draft.desc)}"></label>
      <div class="grid2">
        <label class="field"><span>Sprache Begriff (für Vorlesen)</span><select class="input" data-meta="langA">${langOpts(draft.langA)}</select></label>
        <label class="field"><span>Sprache Definition</span><select class="input" data-meta="langB">${langOpts(draft.langB)}</select></label>
      </div>
    </div>
    <details class="import" ${isNew ? 'open' : ''}>
      <summary>📋 Text importieren (Quizlet, Excel, Word, Anki …)</summary>
      <p class="small muted">In Quizlet: Set öffnen → „…“ → Exportieren → Text kopieren und hier einfügen. Aus Excel/Numbers einfach zwei Spalten kopieren.</p>
      <textarea class="input" rows="6" data-imp placeholder="Haus&#9;house&#10;Baum&#9;tree"></textarea>
      <div class="grid2" style="margin-top:10px">
        <label class="field"><span>Zwischen Begriff und Definition</span>
          <select class="input" data-ts><option value="auto">Automatisch erkennen</option><option value="tab">Tab</option><option value=",">Komma</option><option value=" - ">Bindestrich ( - )</option><option value=" = ">Gleichheitszeichen ( = )</option><option value=":">Doppelpunkt</option></select></label>
        <label class="field"><span>Zwischen Karten</span>
          <select class="input" data-cs><option value="nl">Neue Zeile</option><option value="semi">Semikolon</option><option value="blank">Leerzeile</option></select></label>
      </div>
      <div class="row" style="margin-top:10px"><span class="small muted" data-prev>0 Karten erkannt</span><span class="spacer"></span>
        <label class="check small"><input type="checkbox" data-swap> Seiten tauschen</label>
        <button class="btn primary small" data-act="import">Hinzufügen</button></div>
    </details>
    <div class="row" style="margin:16px 0 8px"><h2 style="margin:0">Karten <span class="muted small" data-count></span></h2><span class="spacer"></span>
      <button class="btn small" data-act="swapall" title="Begriff und Definition bei allen Karten tauschen">⇄ Seiten tauschen</button></div>
    <div data-rows>${draft.cards.map(rowHtml).join('')}</div>
    <button class="btn" data-act="add" style="width:100%;border-style:dashed">+ Karte hinzufügen</button>
    <button class="btn" data-act="labels" style="width:100%;border-style:dashed;margin-top:8px">📍 Bild beschriften (z. B. Anatomie): jede Stelle wird eine Karte</button>
    <p class="small muted">Tipp: <kbd>Tab</kbd> im letzten Feld legt eine neue Karte an · <kbd>⌘/Strg</kbd>+<kbd>S</kbd> speichert. Mehrere richtige Antworten mit Komma oder „/“ trennen, Optionales in Klammern: „(to) go“. Beim Import mit Tab wird eine dritte Spalte zur Notiz.</p>
    <div class="sticky-actions">
      ${isNew ? '' : '<a class="btn" href="#/set/' + draft.id + '">Abbrechen</a>'}
      <button class="btn primary" data-act="save">Speichern</button>
    </div>`;
  const rows = $('[data-rows]', app);
  const autosize = t => { if (t.hidden) return; t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
  const renumber = () => { $$('.edit-row', rows).forEach((r, i) => r.querySelector('.num').textContent = i + 1); $('[data-count]', app).textContent = `(${draft.cards.filter(c => c.a || c.b || c.img).length})`; };
  $$('textarea', rows).forEach(autosize); renumber();
  const cardOf = el => draft.cards.find(c => c.id === el.closest('.edit-row').dataset.id);
  const redraw = c => { const i = draft.cards.indexOf(c); $(`[data-id="${c.id}"]`, rows).outerHTML = rowHtml(c, i); $$(`[data-id="${c.id}"] textarea:not([hidden])`, rows).forEach(autosize); dirty = true; };
  const addRow = (a = '', b = '', focus = true, note = '', extra = {}) => {
    const c = Object.assign(makeCard(a, b, note), extra); draft.cards.push(c);
    rows.insertAdjacentHTML('beforeend', rowHtml(c, draft.cards.length - 1));
    const r = rows.lastElementChild; $$('textarea', r).forEach(autosize);
    if (focus) r.querySelector('textarea').focus();
    renumber(); dirty = true;
  };
  const updPrev = () => {
    const n = parseImport($('[data-imp]', app).value, $('[data-ts]', app).value, $('[data-cs]', app).value).length;
    $('[data-prev]', app).textContent = `${plural(n, 'Karte', 'Karten')} erkannt`;
  };
  app.oninput = e => {
    const t = e.target;
    if (t.dataset.f) { const c = draft.cards.find(c => c.id === t.closest('.edit-row').dataset.id); c[t.dataset.f] = t.value; autosize(t); renumber(); dirty = true; }
    else if (t.dataset.meta) { draft[t.dataset.meta] = t.value; dirty = true; }
    else if (t.matches('[data-imp]')) updPrev();
  };
  app.onchange = e => { if (e.target.matches('[data-ts],[data-cs]')) updPrev(); };
  rows.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.shiftKey && e.target.dataset.f === 'b' && e.target.closest('.edit-row') === rows.lastElementChild) { e.preventDefault(); addRow(); }
  });
  const save = () => {
    const cards = draft.cards.map(c => ({ ...c, a: c.a.trim(), b: c.b.trim(), note: c.note.trim() })).filter(c => c.a || c.b || c.img);
    if (!draft.title.trim()) { toast('Bitte gib einen Titel ein'); $('[data-meta=title]', app).focus(); return; }
    // Lernstand zurücksetzen, wenn sich der Inhalt einer Karte geändert hat
    const old = set ? Object.fromEntries(JSON.parse(start).cards.map(c => [c.id, c])) : {};
    for (const c of cards) { const o = old[c.id]; if (o && (o.a !== c.a || o.b !== c.b)) for (const d of ['a', 'b']) { c.p[d].learn = 0; c.p[d].h = ''; } }
    const result = { ...draft, title: draft.title.trim(), desc: draft.desc.trim(), cards, updated: Date.now() };
    Store.sync();
    const live = realSet(result.id); // fehlt, wenn das Set neu ist oder inzwischen woanders gelöscht wurde
    if (live) { const now = JSON.parse(JSON.stringify(live)); merge(JSON.parse(start), Object.assign(live, result), now); }
    else Store.data.sets.push(result);
    Store.save(); dirty = false; toast('Gespeichert'); location.hash = `#/set/${esc(result.id)}`;
  };
  app.onclick = e => {
    if (e.target.closest('[data-del]')) {
      const r = e.target.closest('.edit-row'); draft.cards = draft.cards.filter(c => c.id !== r.dataset.id); r.remove(); renumber(); dirty = true; return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') addRow();
    if (act === 'note') { const r = e.target.closest('.edit-row'), t = $('[data-f=note]', r); t.hidden = false; e.target.remove(); autosize(t); t.focus(); }
    if (act === 'noimg') { const c = cardOf(e.target); c.img = ''; c.pin = null; redraw(c); }
    if (act === 'img') { const c = cardOf(e.target); Img.choose().then(id => { if (id && $(`[data-id="${c.id}"]`, rows)) { c.img = id; c.pin = null; redraw(c); } }); }
    if (act === 'labels') {
      // vorhandenes beschriftetes Bild weiterbearbeiten oder ein neues wählen
      const have = draft.cards.find(c => c.pin)?.img;
      const start = id => id && labelDialog(id, draft.cards.filter(c => c.img === id && c.pin), list => {
        const keep = new Set(list.map(x => x.card).filter(Boolean));
        for (const c of draft.cards.filter(c => c.img === id && c.pin && !keep.has(c))) { draft.cards = draft.cards.filter(x => x !== c); $(`[data-id="${c.id}"]`, rows).remove(); }
        for (const x of list) if (x.card) { x.card.a = x.name; redraw(x.card); } else addRow(x.name, '', false, '', { img: id, pin: x.pin });
        for (const c of draft.cards.filter(c => !c.a && !c.b && !c.img)) { draft.cards = draft.cards.filter(x => x !== c); $(`[data-id="${c.id}"]`, rows)?.remove(); }
        renumber(); dirty = true; toast(`${plural(list.length, 'Stelle', 'Stellen')} übernommen – Speichern nicht vergessen`);
      });
      if (have && confirm('Vorhandenes beschriftetes Bild weiterbearbeiten?\n\n„Abbrechen“ wählt ein neues Bild.')) start(have); else Img.choose().then(start);
    }
    if (act === 'save') save();
    if (act === 'swapall') {
      // Karten, deren Definition nur ein Bild ist, lassen sich nicht umdrehen
      draft.cards.filter(c => !c.img || c.b.trim()).forEach(c => { [c.a, c.b] = [c.b, c.a]; c.p = { a: c.p.b, b: c.p.a }; });
      [draft.langA, draft.langB] = [draft.langB, draft.langA];
      $('[data-meta=langA]', app).value = draft.langA; $('[data-meta=langB]', app).value = draft.langB;
      $$('.edit-row', rows).forEach(r => { const c = draft.cards.find(c => c.id === r.dataset.id); r.querySelector('[data-f=a]').value = c.a; r.querySelector('[data-f=b]').value = c.b; });
      dirty = true;
    }
    if (act === 'import') {
      let pairs = parseImport($('[data-imp]', app).value, $('[data-ts]', app).value, $('[data-cs]', app).value);
      if (!pairs.length) { toast('Nichts erkannt – Trennzeichen prüfen'); return; }
      if ($('[data-swap]', app).checked) pairs = pairs.map(([a, b, n]) => [b, a, n]);
      // leere Startzeilen entfernen
      const empties = draft.cards.filter(c => !c.a && !c.b && !c.img).map(c => c.id);
      draft.cards = draft.cards.filter(c => !empties.includes(c.id));
      empties.forEach(id => rows.querySelector(`[data-id="${id}"]`)?.remove());
      pairs.forEach(([a, b, n]) => addRow(a, b, false, n));
      $('[data-imp]', app).value = ''; updPrev();
      toast(`${plural(pairs.length, 'Karte', 'Karten')} hinzugefügt – Speichern nicht vergessen`);
      $('details.import', app).open = false;
    }
  };
  const onKey = e => { if ((e.metaKey || e.ctrlKey) && e.key === 's') { e.preventDefault(); save(); } };
  document.addEventListener('keydown', onKey);
  const onLeave = e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onLeave);
  cleanupFns.push(() => { document.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', onLeave); });
  if (isNew) $('[data-meta=title]', app).focus();
}

/* ---------- Bild beschriften: Stelle antippen, Namen eintragen ---------- */
function labelDialog(imgId, cards, done) {
  const list = cards.map(card => ({ card, name: card.a, pin: card.pin }));
  const dlg = document.createElement('dialog'); dlg.className = 'dlg big';
  dlg.innerHTML = `<h2 style="margin-top:0">Bild beschriften</h2><p class="muted small">Tippe im Bild auf eine Stelle und trage ihren Namen ein.</p>
    <div class="pic edit"><span data-stage><img data-img="${esc(imgId)}" alt="Bild zum Beschriften"></span></div>
    <div class="stack" data-list style="margin-top:12px"></div>
    <div class="row" style="margin-top:14px;justify-content:flex-end"><button class="btn ghost" data-x="cancel">Abbrechen</button><button class="btn primary" data-x="ok">Übernehmen</button></div>`;
  const stage = $('[data-stage]', dlg), box = $('[data-list]', dlg);
  const draw = focus => {
    $$('.dot', stage).forEach(d => d.remove());
    stage.insertAdjacentHTML('beforeend', list.map((x, i) => `<i class="dot num" style="${pinStyle(x.pin)}">${i + 1}</i>`).join(''));
    box.innerHTML = list.map((x, i) => `<div class="answer-row"><span class="numtag">${i + 1}</span><input class="input" data-i="${i}" value="${esc(x.name)}" placeholder="Name der Stelle" aria-label="Name der Stelle ${i + 1}" autocapitalize="off"><button class="icon-btn" data-rm="${i}" aria-label="Stelle ${i + 1} entfernen">✕</button></div>`).join('');
    if (focus) $(`[data-i="${list.length - 1}"]`, box).focus({ preventScroll: true });
  };
  stage.onclick = e => {
    const r = $('img', stage).getBoundingClientRect(); if (!r.width || !r.height) return;
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height; if (x < 0 || y < 0 || x > 1 || y > 1) return;
    list.push({ card: null, name: '', pin: { x, y } }); draw(true);
  };
  box.oninput = e => { list[+e.target.dataset.i].name = e.target.value; };
  dlg.onclick = e => {
    const rm = e.target.closest('[data-rm]'); if (rm) { list.splice(+rm.dataset.rm, 1); return draw(); }
    const x = e.target.closest('[data-x]')?.dataset.x;
    if (x === 'cancel') dlg.close();
    if (x === 'ok') {
      list.forEach(l => { l.name = l.name.trim(); });
      const empty = list.findIndex(l => !l.name); if (empty >= 0) { $(`[data-i="${empty}"]`, box).focus(); return toast(`Stelle ${empty + 1} braucht noch einen Namen`); }
      dlg.close(); done(list);
    }
  };
  dlg.onclose = () => dlg.remove(); cleanupFns.push(() => dlg.remove());
  document.body.appendChild(dlg); dlg.showModal(); draw();
}

/* ---------- gemeinsame Bausteine für Lernmodi ---------- */
function modeHead(set, title, tools = '') {
  return `<header class="mode-head"><a class="back" href="#/set/${esc(set.id)}">←</a><h1>${title}</h1><div class="tools">${tools}</div></header>`;
}
function starFilter(set, key) {
  if (set.hardOnly) return '';
  const all = allUnits(set), star = all.some(FILTERS.star), hard = all.filter(FILTERS.hard).length;
  if (!star && !hard) return '';
  const f = filterOf(set, key, all), o = (k, t) => `<option value="${k}" ${f === k ? 'selected' : ''}>${t}</option>`;
  return `<select data-filter title="Welche Karten?">${o('all', 'Alle Karten')}${star ? o('star', 'Nur ⭐') : ''}${hard ? o('hard', `Nur schwierige (${hard})`) : ''}</select>`;
}
function bindStar(set, key) {
  const f = $('[data-filter]', app);
  if (f) f.onchange = () => { Store.data.ui[key + 'Filter'] = f.value; Store.save(); route(); };
}
function charBar(lang) {
  const k = (lang || '').split('-')[0];
  return CHARS[k] ? `<div class="chars">${CHARS[k].split(' ').map(ch => `<button type="button" tabindex="-1" data-ch="${ch}">${ch}</button>`).join('')}</div>` : '';
}
function bindChars(input) {
  $$('[data-ch]', app).forEach(b => b.onmousedown = e => {
    e.preventDefault();
    const s = input.selectionStart, en = input.selectionEnd;
    input.value = input.value.slice(0, s) + b.dataset.ch + input.value.slice(en);
    input.selectionStart = input.selectionEnd = s + b.dataset.ch.length; input.focus();
  });
}
function feedbackHtml(res, answer, given) {
  if (res.ok) return `<div class="feedback ${res.kind === 'exact' || res.kind === 'mc' ? 'ok' : 'warn'}">✓ ${gradeNote[res.kind] || pick(['Super!', 'Richtig!', 'Genau!', 'Stark!'])}${res.kind !== 'exact' && res.kind !== 'mc' ? `<span class="sol">${esc(answer)}</span>` : ''}</div>`;
  return `<div class="feedback bad">✗ ${res.kind === 'empty' ? 'Übersprungen.' : res.kind === 'article' ? 'Der Artikel fehlt oder ist falsch.' : 'Nicht ganz.'} Richtig wäre:<span class="sol">${esc(answer)}</span>${given ? `<span class="small">Deine Antwort: <span class="you">${esc(given)}</span></span>` : ''}</div>`;
}
const pick = a => a[Math.floor(Math.random() * a.length)];

/* ---------- Karteikarten ---------- */
function viewFlash(set) {
  const key = 'flash';
  let cards = unitsOf(set, key);
  if (Store.data.ui.flashShuffle) cards = shuffle(cards);
  let i = 0, flipped = false;
  let sortMode = !!Store.data.ui.flashSort;
  let known = [], unknown = [];
  const render = () => {
    if (i >= cards.length) return sortMode ? sortDone() : (i = 0, render());
    const c = cards[i].card; const q = qa(set, c, cards[i].d);
    app.innerHTML = modeHead(set, 'Karteikarten', `${dirSelect(set)}${starFilter(set, key)}`) + `
      ${sortMode ? `<div class="progress"><span style="color:var(--bad)">${unknown.length} noch lernen</span><div class="bar"><i class="p" style="width:${i / cards.length * 100}%"></i></div><span style="color:var(--ok)">${known.length} gewusst</span></div>` : ''}
      <div class="flash-wrap"><div class="flash ${flipped ? 'flipped' : ''}" data-card>
        <div class="face front"><span class="side">${esc(q.pside)}</span><div class="corner">${sayBtn(q.prompt, q.pl)}<button class="icon-btn ${c.star ? 'on' : ''}" data-star>${c.star ? '★' : '☆'}</button></div><div class="in">${q.pImg ? picHtml(c, set) : ''}${q.pImg && !q.prompt ? '' : esc(q.prompt)}</div></div>
        <div class="face back"><span class="side">${esc(q.aside)}</span><div class="corner">${sayBtn(q.answer, q.al)}<button class="icon-btn ${c.star ? 'on' : ''}" data-star>${c.star ? '★' : '☆'}</button></div><div class="in">${esc(q.answer)}${answerExtra(q, set)}</div></div>
      </div></div>
      ${sortMode ? `<div class="sort-btns"><button class="btn no" data-act="no">✗ Noch lernen <kbd>←</kbd></button><button class="btn yes" data-act="yes">✓ Gewusst <kbd>→</kbd></button></div>`
        : `<div class="flash-ctrl"><button class="btn" data-act="prev" aria-label="Zurück">←</button><span class="count">${i + 1} / ${cards.length}</span><button class="btn" data-act="next" aria-label="Weiter">→</button></div>`}
      <div class="row" style="justify-content:center;margin-top:14px">
        <label class="check small"><input type="checkbox" data-opt="flashSort" ${sortMode ? 'checked' : ''}> Sortieren (gewusst / nicht gewusst)</label>
        <label class="check small"><input type="checkbox" data-opt="flashShuffle" ${Store.data.ui.flashShuffle ? 'checked' : ''}> Mischen</label>
        <label class="check small"><input type="checkbox" data-opt="autoSpeak" ${S().autoSpeak ? 'checked' : ''}> Automatisch vorlesen</label>
      </div>
      <p class="hint center"><kbd>Leertaste</kbd> umdrehen · <kbd>←</kbd>/<kbd>→</kbd> ${sortMode ? 'sortieren' : 'blättern'} · <kbd>S</kbd> markieren · <kbd>V</kbd> vorlesen${sortMode ? ' · Wischen geht auch' : ''}</p>`;
    bindDir(set); bindStar(set, key);
    if (S().autoSpeak) TTS.speak(flipped ? q.answer : q.prompt, flipped ? q.al : q.pl);
    const card = $('[data-card]', app);
    // Wischen
    let sx = null, moved = false;
    card.onpointerdown = e => { sx = e.clientX; moved = false; };
    card.onpointermove = e => { if (sx === null || !sortMode) return; const dx = e.clientX - sx; if (Math.abs(dx) > 10) moved = true; card.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)${flipped ? ' rotateX(180deg)' : ''}`; card.classList.toggle('swipe-l', dx < -60); card.classList.toggle('swipe-r', dx > 60); };
    card.onpointerup = card.onpointercancel = e => {
      if (sx === null) return; const dx = e.clientX - sx; sx = null; card.style.transform = '';
      card.classList.remove('swipe-l', 'swipe-r');
      if (Math.abs(dx) > 80) { moved = true; sortMode ? sort(dx > 0) : (dx > 0 ? go(-1) : go(1)); }
    };
    card.onclick = e => { if (e.target.closest('button')) return; if (moved) { moved = false; return; } flip(); };
    render.q = q;
  };
  const flip = () => {
    flipped = !flipped; $('[data-card]', app)?.classList.toggle('flipped', flipped);
    const q = render.q; if (S().autoSpeak) TTS.speak(flipped ? q.answer : q.prompt, flipped ? q.al : q.pl);
  };
  const go = d => { i = (i + d + cards.length) % cards.length; flipped = false; render(); };
  const sort = ok => { (ok ? known : unknown).push(cards[i]); record(cards[i].card, cards[i].d, ok); Store.save(); i++; flipped = false; render(); };
  const sortDone = () => {
    app.innerHTML = modeHead(set, 'Karteikarten') + `<div class="qcard center stack">
      <div class="celebrate">${unknown.length ? '💪' : '🎉'}</div>
      <h2 style="margin:0">${unknown.length ? 'Runde geschafft!' : 'Alles gewusst!'}</h2>
      <p class="muted">${known.length} gewusst · ${unknown.length} noch lernen</p>
      <div class="row" style="justify-content:center">
        ${unknown.length ? `<button class="btn primary" data-act="again-unknown">Die ${unknown.length} nochmal <kbd>Enter</kbd></button>` : ''}
        <button class="btn ${unknown.length ? '' : 'primary'}" data-act="restart">Von vorne</button>
        <a class="btn" href="#/learn/${esc(set.id)}">Weiter mit Lernen</a>
      </div></div>`;
  };
  app.onclick = e => {
    const star = e.target.closest('[data-star]');
    if (star) { const c = cards[i].card; c.star = !c.star; Store.save(); $$('[data-star]', app).forEach(s => { s.classList.toggle('on', c.star); s.textContent = c.star ? '★' : '☆'; }); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'prev') go(-1);
    if (act === 'next') go(1);
    if (act === 'yes') sort(true);
    if (act === 'no') sort(false);
    if (act === 'again-unknown') { cards = shuffle(unknown); known = []; unknown = []; i = 0; render(); }
    if (act === 'restart') { cards = Store.data.ui.flashShuffle ? shuffle(unitsOf(set, key)) : unitsOf(set, key); known = []; unknown = []; i = 0; render(); }
  };
  app.onchange = e => {
    const o = e.target.dataset.opt; if (!o) return;
    if (o === 'autoSpeak') { S().autoSpeak = e.target.checked; Store.save(); return; }
    Store.data.ui[o] = e.target.checked; Store.save();
    if (o === 'flashSort') { sortMode = e.target.checked; known = []; unknown = []; i = 0; }
    if (o === 'flashShuffle') { cards = e.target.checked ? shuffle(unitsOf(set, key)) : unitsOf(set, key); i = 0; }
    flipped = false; render();
  };
  keyHandler = e => {
    if (typing(e)) return;
    if (!$('[data-card]', app)) { if (e.key === 'Enter') $('[data-act=again-unknown]', app)?.click(); return; }
    if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); flip(); }
    else if (e.key === 'ArrowRight') sortMode ? sort(true) : go(1);
    else if (e.key === 'ArrowLeft') sortMode ? sort(false) : go(-1);
    else if (e.key === 's') $('[data-star]', app)?.click();
    else if (e.key === 'v') { const q = render.q; TTS.speak(flipped ? q.answer : q.prompt, flipped ? q.al : q.pl); }
  };
  if (!cards.length) { app.innerHTML = modeHead(set, 'Karteikarten') + '<p>Keine Karten.</p>'; return; }
  render();
}

/* ---------- Lernen (adaptiv: Multiple Choice → Schreiben → gemeistert) ---------- */
function viewLearn(set) {
  const key = 'learn';
  const kind = () => Store.data.ui.learnKind || 'mixed';
  let queue = [], roundCards = [], round = 0, stats = { right: 0, wrong: 0 };
  const units = unitsOf(set, key, true);
  // Schwierige Wörter sind oft schon "gemeistert": dafür zählt ein eigener Stand nur für diese Sitzung
  const session = filterOf(set, key) === 'hard' ? new Map() : null;
  const lvl = u => (session ? session.get(u) || 0 : u.card.p[u.d].learn);
  const setLvl = (u, v) => {
    const p = u.card.p[u.d];
    if (session) { session.set(u, v); p.learn = v ? Math.max(p.learn, v) : Math.min(p.learn, 1); } else p.learn = v;
    if (p.learn >= 2) graduate(set, u);
  };
  const counts = () => ({ n: units.length, m: units.filter(u => lvl(u) >= 2).length, f: units.filter(u => lvl(u) === 1).length });
  const tools = () => `${dirSelect(set)}${starFilter(set, key)}<select data-kind title="Fragetyp">
      <option value="mixed" ${kind() === 'mixed' ? 'selected' : ''}>Multiple Choice + Schreiben</option>
      <option value="write" ${kind() === 'write' ? 'selected' : ''}>Nur Schreiben</option>
      <option value="mc" ${kind() === 'mc' ? 'selected' : ''}>Nur Multiple Choice</option></select>`;
  const head = () => {
    const { n, m, f } = counts();
    return modeHead(set, 'Lernen', tools()) + `<div class="progress"><span>Runde ${round}</span><div class="bar"><i class="m" style="width:${n ? m / n * 100 : 0}%"></i><i class="f" style="width:${n ? f / n * 100 : 0}%"></i></div><span>${m}/${n}</span></div>`;
  };
  const bindHead = () => {
    bindDir(set); bindStar(set, key);
    const k = $('[data-kind]', app); if (k) k.onchange = () => { Store.data.ui.learnKind = k.value; Store.save(); route(); };
  };
  function startRound() {
    const open = units.filter(u => lvl(u) < 2);
    if (!open.length) return finished();
    round++; stats = { right: 0, wrong: 0 };
    // angefangene Karten zuerst, dann neue
    const order = open.filter(u => lvl(u) === 1).concat(open.filter(u => !lvl(u)));
    // beide Richtungen einer Karte möglichst nicht in derselben Runde – sonst verrät die eine die andere
    const seen = new Set(), once = order.filter(u => !seen.has(u.card) && seen.add(u.card));
    roundCards = once.slice(0, S().roundSize);
    queue = shuffle(roundCards).map(u => ({ u, tries: 0 }));
    next();
  }
  function next() {
    timers.forEach(clearTimeout); timers = [];
    if (!queue.length) return roundSummary();
    ask(queue.shift());
  }
  function ask(item) {
    const u = item.u, c = u.card; const q = qa(set, c, u.d);
    const dis = distractors(set, c, q.d);
    const type = kind() === 'write' || dis.length < 1 ? 'write' : kind() === 'mc' ? 'mc' : lvl(u) === 0 ? 'mc' : 'write';
    let answered = false;
    const finish = (ok, resHtml, extra) => {
      answered = true; record(c, u.d, ok);
      if (ok) {
        stats.right++;
        setLvl(u, type === 'mc' && kind() === 'mixed' ? 1 : 2);
      } else {
        stats.wrong++; setLvl(u, 0);
        if (item.tries < 3) queue.splice(Math.min(queue.length, 2 + Math.floor(Math.random() * 2)), 0, { u, tries: item.tries + 1 });
      }
      Store.save();
      $('[data-fb]', app).innerHTML = resHtml;
      const prog = $('.progress', app); if (prog) prog.outerHTML = head().split('</header>')[1];
      if (ok && !extra) later(next, S().advanceMs);
      else if (extra) extra();
    };
    app.innerHTML = head() + `<div class="qcard">
      <div class="qlabel">${esc(q.pside)} ${lvl(u) === 1 ? '<span class="lvl l1" title="vertraut"></span>' : ''}</div>
      ${promptHtml(q, set)}
      ${type === 'mc' ? `<div class="qlabel" style="margin-bottom:8px">Wähle die richtige Antwort</div><div class="options">${shuffle([q.answer, ...dis]).map((o, k) => `<button class="opt" data-o="${esc(o)}"><span class="k">${k + 1}</span><span>${esc(o)}</span></button>`).join('')}</div>`
        : `<div class="qlabel" style="margin-bottom:8px">Deine Antwort (${esc(q.aside)})</div>
           <form class="answer-row" data-form autocomplete="off"><input class="input" data-in autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Antwort eintippen"><button class="btn primary">OK</button></form>
           ${charBar(q.al)}
           <div class="row" style="margin-top:8px"><button class="btn ghost small" data-act="hint">💡 Tipp</button><button class="btn ghost small" data-act="dunno">Weiß ich nicht</button><span class="muted" data-hint></span></div>`}
      <div data-fb></div>
    </div>
    <p class="hint center">${type === 'mc' ? '<kbd>1</kbd>–<kbd>4</kbd> wählen' : '<kbd>Enter</kbd> prüfen'} · <kbd>Enter</kbd> weiter</p>`;
    bindHead();
    if (S().autoSpeak) TTS.speak(q.prompt, q.pl);
    const cont = () => {
      $('[data-fb]', app).insertAdjacentHTML('beforeend', `<div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn primary" data-act="next">Weiter <kbd>Enter</kbd></button></div>`);
      $('[data-act=next]', app).focus();
    };
    if (type === 'mc') {
      const choose = btn => {
        if (answered || !btn) return;
        const ok = btn.dataset.o === q.answer;
        $$('.opt', app).forEach(b => { b.disabled = true; if (b.dataset.o === q.answer) b.classList.add('correct'); });
        if (!ok) btn.classList.add('wrong');
        if (ok && S().autoSpeak) TTS.speak(q.answer, q.al);
        finish(ok, feedbackHtml({ ok, kind: 'mc' }, q.answer) + (ok ? '' : answerExtra(q, set)), ok ? null : cont);
      };
      app.onclick = e => {
        if (e.target.closest('[data-act=next]')) return next();
        choose(e.target.closest('.opt'));
      };
      keyHandler = e => {
        if (!answered && /^[1-4]$/.test(e.key)) choose($$('.opt', app)[+e.key - 1]);
        else if (answered && e.key === 'Enter' && $('[data-act=next]', app)) { e.preventDefault(); next(); }
      };
    } else {
      const input = $('[data-in]', app); input.focus(); bindChars(input);
      const override = res => `<button class="btn ghost small" data-act="override" style="margin-top:8px">Ich hatte recht</button>`;
      const submit = (given) => {
        if (answered) return;
        const res = check(q, given);
        input.disabled = true; $('[data-form] button', app).disabled = true; $('[data-act=dunno]', app)?.parentElement.remove();
        if (res.ok && S().autoSpeak) TTS.speak(q.answer, q.al);
        if (res.ok) return finish(true, feedbackHtml(res, q.answer));
        finish(false, feedbackHtml(res, q.answer, given) + answerExtra(q, set) + (given.trim() ? override() : ''), () => {
          if (S().retype) {
            $('[data-fb]', app).insertAdjacentHTML('beforeend', `<div style="margin-top:12px"><div class="qlabel" style="margin-bottom:6px">Zum Einprägen abtippen:</div><form class="answer-row" data-retype autocomplete="off"><input class="input" data-in2 autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${esc(q.answer)}"><button class="btn primary">OK</button></form></div>`);
            const r = $('[data-in2]', app); r.focus();
            $('[data-retype]', app).onsubmit = ev => { ev.preventDefault(); if (check(q, r.value).ok) next(); else { r.classList.add('shake'); toast('Noch nicht ganz – schau genau hin'); } };
          } else cont();
        });
      };
      $('[data-form]', app).onsubmit = e => { e.preventDefault(); submit(input.value); };
      app.onclick = e => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'dunno') submit('');
        if (act === 'hint') { $('[data-hint]', app).textContent = hintText(q); input.focus(); }
        if (act === 'next') next();
        if (act === 'override') {
          // Fehler zurücknehmen: als richtig werten
          stats.wrong--; stats.right++;
          const idx = queue.findIndex(x => x.u === u); if (idx >= 0) queue.splice(idx, 1);
          c.p[u.d].h = c.p[u.d].h.slice(0, -1) + '1'; setLvl(u, 2); Store.save(); next();
        }
      };
      keyHandler = e => { if (answered && e.key === 'Enter' && !$('[data-in2]', app) && !typing(e)) { e.preventDefault(); next(); } };
    }
  }
  function roundSummary() {
    const { n, m, f } = counts();
    app.innerHTML = head() + `<div class="qcard stack">
      <h2 style="margin:0">Runde ${round} geschafft ${stats.wrong ? '💪' : '🔥'}</h2>
      <div class="lists">
        <div class="stat"><b style="color:var(--ok)">${m}</b><span>gemeistert</span></div>
        <div class="stat"><b style="color:var(--warn)">${f}</b><span>vertraut</span></div>
        <div class="stat"><b>${n - m - f}</b><span>noch neu</span></div>
      </div>
      <ul class="term-list">${roundCards.map(u => `<li><div class="t">${lvlDot(lvl(u))}${esc(u.card.a)}</div><div class="d">${esc(u.card.b)}${u.card.b ? '' : picHtml(u.card, set, 'thumb')}</div><div></div></li>`).join('')}</ul>
      <div class="row" style="justify-content:flex-end"><button class="btn primary" data-act="go">Weiter <kbd>Enter</kbd></button></div>
    </div>`;
    bindHead();
    app.onclick = e => { if (e.target.closest('[data-act=go]')) startRound(); };
    keyHandler = e => { if (e.key === 'Enter' && !typing(e)) { e.preventDefault(); startRound(); } };
  }
  function finished() {
    app.innerHTML = head() + `<div class="qcard center stack">
      <div class="celebrate">🏆</div><h2 style="margin:0">${session ? 'Schwierige Wörter geschafft!' : `Alles gemeistert${set.dir === 'mix' ? ' – in beiden Richtungen' : ` (${esc(sideName(set, set.dir))} → ${esc(sideName(set, other(set.dir)))})`}!`}</h2>
      <p class="muted">Die Karten sind jetzt in der Langzeitwiederholung und kommen wieder, kurz bevor du sie vergessen würdest.</p>
      <div class="row" style="justify-content:center">
        <a class="btn primary" href="#/test/${esc(set.id)}">Test machen</a>
        <a class="btn" href="#/match/${esc(set.id)}">Zuordnen spielen</a>
        <button class="btn" data-act="reset">Lernen neu starten</button>
      </div></div>`;
    bindHead();
    app.onclick = e => { if (e.target.closest('[data-act=reset]')) { if (session) session.clear(); else units.forEach(u => { u.card.p[u.d].learn = 0; }); Store.save(); round = 0; startRound(); } };
  }
  if (!units.length) { app.innerHTML = modeHead(set, 'Lernen', tools()) + '<p>Keine Karten.</p>'; bindHead(); return; }
  startRound();
}

/* ---------- Langzeitwiederholung (Spaced Repetition) ---------- */
function viewReview(onlySet) {
  const sets = onlySet ? [onlySet] : Store.data.sets;
  let queue = shuffle(dueItems(sets)).concat(freshToday(sets).items);
  const total = queue.length; let done = 0, shown = false, cur = null;
  const back = onlySet ? `#/set/${onlySet.id}` : '#/';
  const head = () => `<header class="mode-head"><a class="back" href="${back}">←</a><h1>Langzeit-Wiederholung${onlySet ? ` · ${esc(onlySet.title)}` : ''}</h1></header>
    <div class="progress"><span>${done} erledigt</span><div class="bar"><i class="p" style="width:${total ? done / total * 100 : 0}%"></i></div><span>${queue.length} übrig</span></div>`;
  const render = () => {
    if (!queue.length) return empty();
    cur = queue[0]; shown = false;
    const { set, card, d } = cur; const q = qa(set, card, d);
    const isNew = !card.p[d].srs;
    app.innerHTML = head() + `<div class="qcard">
      <div class="qlabel">${esc(set.title)} · ${esc(q.pside)} ${isNew ? '<span class="badge" style="background:var(--primary)">neu</span>' : ''}</div>
      ${promptHtml(q, set)}
      <form class="answer-row" data-form autocomplete="off"><input class="input" data-in autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Antwort tippen (optional) – Enter zeigt Lösung"><button class="btn primary">Zeigen</button></form>
      <div class="row" style="margin-top:8px" data-hintrow><button class="btn ghost small" data-act="hint">💡 Tipp</button><span class="muted" data-hint></span></div>
      <div data-reveal></div>
    </div>
    <p class="hint center"><kbd>Enter</kbd> Lösung zeigen · dann <kbd>1</kbd> Nochmal · <kbd>2</kbd> Schwer · <kbd>3</kbd> Gut · <kbd>4</kbd> Leicht</p>`;
    const input = $('[data-in]', app);
    if (matchMedia('(pointer:fine)').matches) input.focus();
    if (S().autoSpeak) TTS.speak(q.prompt, q.pl);
    $('[data-form]', app).onsubmit = e => { e.preventDefault(); reveal(q, input.value); };
  };
  const reveal = (q, given) => {
    if (shown) return; shown = true;
    const { set, card, d } = cur;
    const res = given.trim() ? check(q, given) : null;
    // Vorschau inklusive Prüfungsdatum: später als die Prüfung gibt es keinen Termin
    const opts = [1, 2, 3, 4].map(g => { const x = schedule(card.p[d], g), eff = effDue(set, card, x); return eff < x.due ? { ...x, due: eff, ivl: Math.max(1, Math.round((eff - startOfDay(Date.now())) / DAY)) } : x; });
    $('[data-form]', app).remove(); $('[data-hintrow]', app).remove();
    $('[data-reveal]', app).innerHTML = `<hr class="reveal-line">
      <div class="qlabel">${esc(q.aside)}</div>
      <div class="prompt"><span class="txt">${esc(q.answer)}</span>${sayBtn(q.answer, q.al)}</div>${answerExtra(q, set)}
      ${res ? `<div class="feedback ${res.ok ? (res.kind === 'exact' ? 'ok' : 'warn') : 'bad'}">${res.ok ? '✓ ' + (gradeNote[res.kind] || 'Richtig getippt') : `✗ ${res.kind === 'article' ? 'Artikel falsch: ' : ''}Du hast „${esc(given)}“ geschrieben`}</div>` : ''}
      <div class="grades">
        ${['Nochmal', 'Schwer', 'Gut', 'Leicht'].map((l, k) => `<button class="btn g${k + 1}" data-g="${k + 1}">${l}<small>${fmtIvl(opts[k])}</small></button>`).join('')}
      </div>`;
    if (S().autoSpeak) TTS.speak(q.answer, q.al);
    const sugg = res ? (res.ok ? (res.kind === 'exact' ? 3 : 2) : 1) : 3;
    $(`[data-g="${sugg}"]`, app).focus();
  };
  const rate = g => {
    const { set, card, d } = cur, p = card.p[d];
    if (!p.srs) introduce(set);
    p.srs = schedule(p, g);
    if (g >= 3 && p.learn < 1) p.learn = 1;
    record(card, d, g > 1); Store.save();
    queue.shift();
    if (g === 1) queue.splice(Math.min(queue.length, 3), 0, cur); else done++;
    render();
  };
  const empty = () => {
    const { items, waiting } = freshToday(sets); const more = dueItems(sets).length + items.length, now = Date.now();
    const nextDue = realSets(sets).flatMap(s => s.cards.flatMap(c => ['a', 'b'].filter(d => c.p[d].srs && usable(c, d)).map(d => effDue(s, c, c.p[d].srs)))).filter(t => t > now).sort((a, b) => a - b)[0];
    app.innerHTML = head() + `<div class="qcard center stack">
      <div class="celebrate">${done ? '🎉' : '😌'}</div>
      <h2 style="margin:0">${done ? `${plural(done, 'Karte', 'Karten')} wiederholt – fertig für heute!` : 'Nichts fällig'}</h2>
      <p class="muted">${nextDue ? `Nächste Wiederholung: ${new Date(nextDue).toLocaleString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}` : 'Noch keine Karten in der Wiederholung.'}
      ${waiting && !newLeft() ? `<br>Tageslimit für neue Karten erreicht (${S().newPerDay}). Änderbar in den Einstellungen.` : ''}</p>
      <div class="row" style="justify-content:center">
        ${more ? `<button class="btn" data-act="again">Noch ${more} weitere</button>` : ''}${waiting && !newLeft() ? `<button class="btn" data-act="more">+10 neue Karten heute</button>` : ''}
        <a class="btn primary" href="${back}">Zurück</a></div></div>`;
    app.onclick = e => { if (e.target.closest('[data-act=more]')) { Store.data.stats.newIntro[today()] = (Store.data.stats.newIntro[today()] || 0) - 10; Store.save(); route(); } if (e.target.closest('[data-act=again]')) route(); };
  };
  app.onclick = e => {
    const g = e.target.closest('[data-g]'); if (g) return rate(+g.dataset.g);
    if (e.target.closest('[data-act=hint]')) { $('[data-hint]', app).textContent = hintText(qa(cur.set, cur.card, cur.d)); $('[data-in]', app).focus(); }
  };
  keyHandler = e => {
    if (shown && /^[1-4]$/.test(e.key)) { e.preventDefault(); rate(+e.key); }
    else if (!shown && e.key === ' ' && !typing(e)) { e.preventDefault(); $('[data-form]', app)?.requestSubmit(); }
  };
  render();
}

/* ---------- Test ---------- */
function viewTest(set) {
  const key = 'test';
  const ui = Store.data.ui;
  const cfg = { count: Math.min(ui.testCount || 20, unitsOf(set, key).length), types: ui.testTypes || ['write', 'mc', 'tf', 'match'] };
  const setup = () => {
    const n = unitsOf(set, key).length;
    cfg.count = Math.min(Math.max(cfg.count, 1), n);
    const tl = { write: 'Schreiben', mc: 'Multiple Choice', tf: 'Wahr/Falsch', match: 'Zuordnen' };
    app.innerHTML = modeHead(set, 'Test', `${dirSelect(set)}${starFilter(set, key)}`) + `<div class="qcard stack">
      <h2 style="margin:0">Test einrichten</h2>
      <label class="field"><span>Anzahl Fragen: <b data-cv>${cfg.count}</b> von ${n}</span><input type="range" min="1" max="${n}" value="${cfg.count}" data-count style="width:100%"></label>
      <div><div class="qlabel" style="margin-bottom:6px">Fragetypen</div><div class="row">
        ${Object.entries(tl).map(([k, v]) => `<label class="check"><input type="checkbox" data-type="${k}" ${cfg.types.includes(k) ? 'checked' : ''}> ${v}</label>`).join('')}
      </div></div>
      <div class="row" style="justify-content:flex-end"><button class="btn primary" data-act="start">Test starten</button></div></div>`;
    bindDir(set); bindStar(set, key);
    $('[data-count]', app).oninput = e => { cfg.count = +e.target.value; $('[data-cv]', app).textContent = cfg.count; };
    app.onclick = e => {
      if (!e.target.closest('[data-act=start]')) return;
      cfg.types = $$('[data-type]', app).filter(x => x.checked).map(x => x.dataset.type);
      if (!cfg.types.length) return toast('Wähle mindestens einen Fragetyp');
      ui.testCount = cfg.count; ui.testTypes = cfg.types; Store.save(); run();
    };
    keyHandler = e => { if (e.key === 'Enter' && !typing(e)) $('[data-act=start]', app).click(); };
  };
  const run = () => {
    const cards = shuffle(unitsOf(set, key)).slice(0, cfg.count);
    const qs = []; const matchCards = [];
    cards.forEach((u, k) => {
      let t = cfg.types[k % cfg.types.length]; const c = u.card;
      const q = qa(set, c, u.d);
      const dis = distractors(set, c, q.d);
      if ((t === 'mc' || t === 'tf') && !dis.length) t = 'write';
      if (t === 'match' && !q.prompt.trim()) t = dis.length ? 'mc' : 'write'; // Bild ohne Text passt nicht in die Zuordnungsliste
      if (t === 'match') { matchCards.push({ c, q }); return; }
      if (t === 'mc') qs.push({ t, c, q, opts: shuffle([q.answer, ...dis]) });
      else if (t === 'tf') { const truth = Math.random() < .5; qs.push({ t, c, q, shown: truth ? q.answer : dis[0], truth }); }
      else qs.push({ t, c, q });
    });
    // Zuordnen in Gruppen à max. 5; Einzelkarte → Schreiben
    const groups = [];
    for (let k = 0; k < matchCards.length; k += 5) groups.push(matchCards.slice(k, k + 5));
    if (groups.length && groups[groups.length - 1].length === 1) { const { c, q } = groups.pop()[0]; qs.push({ t: 'write', c, q }); }
    groups.forEach(g => qs.push({ t: 'match', items: g, letters: shuffle(g.map((_, k) => k)) }));
    const L = 'ABCDE';
    let num = 0;
    app.innerHTML = modeHead(set, 'Test', '') + `<p class="muted">${plural(cards.length, 'Frage', 'Fragen')} · Antworte in Ruhe, dann unten abgeben.</p>
      <form data-test autocomplete="off">${qs.map((x, qi) => {
        if (x.t === 'match') {
          const start = num + 1; num += x.items.length;
          return `<div class="test-q" data-q="${qi}"><div class="qn">Fragen ${start}–${num} · Zuordnen</div>
            <div class="match-table" style="margin-top:10px"><div>${x.items.map((it, k) => `<div class="mrow" data-mi="${k}"><select class="input" data-m="${qi}-${k}"><option value="">–</option>${x.letters.map((_, j) => `<option value="${j}">${L[j]}</option>`).join('')}</select><span>${esc(it.q.prompt)}</span></div>`).join('')}</div>
            <ol>${x.letters.map((orig, j) => `<li><b>${L[j]}</b> · ${esc(x.items[orig].q.answer)}</li>`).join('')}</ol></div><div class="sol" data-sol></div></div>`;
        }
        num++;
        const head = `<div class="test-q" data-q="${qi}"><div class="qn">Frage ${num} · ${{ write: 'Schreiben', mc: 'Multiple Choice', tf: 'Wahr oder falsch' }[x.t]}</div>${x.q.pImg ? picHtml(x.c, set) : ''}<div class="qp">${esc(promptText(x.q))}</div>`;
        if (x.t === 'write') return head + `<input class="input" data-w="${qi}" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Antwort (${esc(x.q.aside)})"><div class="sol" data-sol></div></div>`;
        if (x.t === 'mc') return head + `<div class="options">${x.opts.map((o, k) => `<label class="opt"><input type="radio" name="mc${qi}" value="${k}" style="margin-top:4px"> <span>${esc(o)}</span></label>`).join('')}</div><div class="sol" data-sol></div></div>`;
        return head + `<div class="muted small">… bedeutet:</div><div class="qp" style="font-weight:400">${esc(x.shown)}</div><div class="row"><label class="opt" style="flex:1"><input type="radio" name="tf${qi}" value="1"> Wahr</label><label class="opt" style="flex:1"><input type="radio" name="tf${qi}" value="0"> Falsch</label></div><div class="sol" data-sol></div></div>`;
      }).join('')}
      <div class="row" style="justify-content:flex-end;margin-top:16px"><button class="btn primary">Test abgeben</button></div></form>`;
    const firstIn = $('[data-w]', app); if (firstIn && matchMedia('(pointer:fine)').matches) firstIn.focus();
    keyHandler = null;
    $('[data-test]', app).onsubmit = e => {
      e.preventDefault();
      let right = 0, all = 0; const wrongCards = [];
      const mark = (it, ok) => { record(it.c, it.q.d, ok); if (ok) right++; else wrongCards.push(it); };
      qs.forEach((x, qi) => {
        const box = $(`[data-q="${qi}"]`, app); const sol = $('[data-sol]', box);
        if (x.t === 'match') {
          x.items.forEach((it, k) => {
            all++; const sel = $(`[data-m="${qi}-${k}"]`, box); const ok = sel.value !== '' && x.letters[+sel.value] === k;
            mark(it, ok);
            sel.closest('.mrow').classList.add(ok ? 'ok' : 'bad');
            if (!ok) sel.closest('.mrow').insertAdjacentHTML('beforeend', `<span class="small" style="color:var(--ok)">→ ${L[x.letters.indexOf(k)]}</span>`);
          });
          return;
        }
        all++; let ok = false, given = '';
        if (x.t === 'write') { given = $(`[data-w="${qi}"]`, box).value; const r = check(x.q, given); ok = r.ok; if (r.kind === 'article') given = 'art'; }
        if (x.t === 'mc') { const v = $(`[name=mc${qi}]:checked`, box); ok = !!v && x.opts[+v.value] === x.q.answer; $$('.opt', box).forEach((l, k) => { if (x.opts[k] === x.q.answer) l.classList.add('correct'); else if (v && +v.value === k) l.classList.add('wrong'); }); }
        if (x.t === 'tf') { const v = $(`[name=tf${qi}]:checked`, box); ok = !!v && (v.value === '1') === x.truth; }
        mark(x, ok);
        box.classList.add(ok ? 'res-ok' : 'res-bad');
        sol.innerHTML = ok ? '<span style="color:var(--ok)">✓ Richtig</span>' : `<span style="color:var(--bad)">✗</span> ${given === 'art' ? 'Artikel falsch. ' : ''}Richtig: <b>${esc(x.q.answer)}</b>${answerExtra(x.q, set)}`;
      });
      $$('input, select', app).forEach(i => i.disabled = true);
      const pct = Math.round(right / all * 100);
      Store.save();
      $('[data-test] > .row', app).outerHTML = '';
      app.insertAdjacentHTML('afterbegin', `<div class="qcard center stack" style="margin-bottom:16px">
        <div class="score-big" style="color:${pct >= 80 ? 'var(--ok)' : pct >= 50 ? 'var(--warn)' : 'var(--bad)'}">${pct}%</div>
        <p class="muted" style="margin:0">${right} von ${all} richtig ${pct === 100 ? '🎉' : ''}</p>
        <div class="row" style="justify-content:center">
          ${wrongCards.length ? `<button class="btn primary" data-act="learnwrong">Die ${wrongCards.length} Fehler lernen</button>` : ''}
          <button class="btn" data-act="new">Neuer Test</button></div></div>`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      app.onclick = ev => {
        const a = ev.target.closest('[data-act]')?.dataset.act;
        if (a === 'new') setup();
        if (a === 'learnwrong') { wrongCards.forEach(x => { x.c.p[x.q.d].learn = 0; }); Store.save(); location.hash = `#/learn/${esc(set.id)}`; }
      };
    };
  };
  if (!unitsOf(set, key).length) { app.innerHTML = modeHead(set, 'Test') + '<p>Keine Karten.</p>'; return; }
  setup();
}

/* ---------- Zuordnen (Zeitspiel) ---------- */
function viewMatch(set) {
  const key = 'match';
  const best = () => Store.data.stats.best[bestKey('match', set)];
  const start = () => {
    const seenText = new Set(); // gleiche Texte wären nicht eindeutig zuzuordnen
    const pool = shuffle(unitsOf(set, key)).map(u => u.card).filter(c => (c.b.trim() || !c.pin) && ![clean(c.a), clean(c.b)].some(t => t && seenText.has(t)) && [clean(c.a), clean(c.b)].every(t => seenText.add(t)));
    const n = Math.min(6, pool.length);
    if (n < 2) { app.innerHTML = modeHead(set, 'Zuordnen') + '<p>Du brauchst mindestens 2 Karten mit Text auf beiden Seiten.</p>'; return; }
    const cards = pool.slice(0, n);
    const tiles = shuffle(cards.flatMap(c => [{ id: c.id, h: esc(c.a), side: 'a' }, { id: c.id, h: c.b.trim() ? esc(c.b) : picHtml(c, null, 'tilepic'), side: 'b' }]));
    let t0 = null, penalty = 0, sel = null, left = n, raf = null, lock = false;
    app.innerHTML = modeHead(set, 'Zuordnen', `${starFilter(set, key)}<span class="timer" data-timer>0,0</span>`) + `
      <p class="muted small">Tippe zusammengehörige Paare an. Falsche Paare kosten 1 Sekunde.${best() ? ` Bestzeit: <b>${(best() / 1000).toFixed(1).replace('.', ',')} s</b>` : ''}</p>
      <div class="match-grid">${tiles.map((x, k) => `<button class="tile" data-k="${k}">${x.h}</button>`).join('')}</div>`;
    bindStar(set, key);
    const tick = () => { if (t0 === null) return; $('[data-timer]', app).textContent = ((performance.now() - t0 + penalty) / 1000).toFixed(1).replace('.', ','); raf = requestAnimationFrame(tick); };
    cleanupFns.push(() => cancelAnimationFrame(raf));
    app.onclick = e => {
      const el = e.target.closest('.tile'); if (!el || lock) return;
      if (t0 === null) { t0 = performance.now(); tick(); }
      const x = tiles[+el.dataset.k];
      if (!sel) { sel = { el, x }; el.classList.add('sel'); return; }
      if (sel.el === el) { el.classList.remove('sel'); sel = null; return; }
      if (sel.x.id === x.id && sel.x.side !== x.side) {
        sel.el.classList.add('gone'); el.classList.add('gone'); sel.el.classList.remove('sel'); sel = null; left--;
        if (!left) {
          cancelAnimationFrame(raf);
          const ms = performance.now() - t0 + penalty; const prev = best(); const rec = !prev || ms < prev;
          if (rec) Store.data.stats.best[bestKey('match', set)] = ms;
          for (let k = 0; k < n; k++) logAnswer();
          Store.save();
          later(() => {
            app.innerHTML = modeHead(set, 'Zuordnen') + `<div class="qcard center stack"><div class="celebrate">${rec ? '🏆' : '⏱️'}</div>
              <h2 style="margin:0">${(ms / 1000).toFixed(1).replace('.', ',')} Sekunden</h2>
              <p class="muted">${rec ? (prev ? 'Neue Bestzeit!' : 'Erste Bestzeit gesetzt!') : `Bestzeit: ${(prev / 1000).toFixed(1).replace('.', ',')} s`}</p>
              <div class="row" style="justify-content:center"><button class="btn primary" data-act="again">Nochmal <kbd>Enter</kbd></button><a class="btn" href="#/set/${esc(set.id)}">Zurück zum Set</a></div></div>`;
            app.onclick = ev => { if (ev.target.closest('[data-act=again]')) start(); };
            keyHandler = ev => { if (ev.key === 'Enter') start(); };
          }, 300);
        }
      } else {
        penalty += 1000; lock = true;
        const a = sel.el; a.classList.remove('sel'); a.classList.add('bad'); el.classList.add('bad'); sel = null;
        later(() => { a.classList.remove('bad'); el.classList.remove('bad'); lock = false; }, 350);
      }
    };
    keyHandler = null;
  };
  start();
}

/* ---------- Blitzrunde: 60 s richtig/falsch ---------- */
function viewBlitz(set) {
  const key = 'blitz';
  const best = () => Store.data.stats.best[bestKey('blitz', set)] || 0;
  const intro = () => {
    app.innerHTML = modeHead(set, 'Blitzrunde', `${dirSelect(set)}${starFilter(set, key)}`) + `<div class="qcard center stack">
      <div class="celebrate">⚡</div><h2 style="margin:0">60 Sekunden – passt das Paar?</h2>
      <p class="muted">Entscheide so schnell wie möglich: <kbd>←</kbd> falsch, <kbd>→</kbd> richtig. Serien geben Bonuspunkte, Fehler kosten 2 Sekunden.${best() ? `<br>Rekord: <b>${best()} Punkte</b>` : ''}</p>
      <div><button class="btn primary" data-act="go">Los geht's <kbd>Enter</kbd></button></div></div>`;
    bindDir(set); bindStar(set, key);
    app.onclick = e => { if (e.target.closest('[data-act=go]')) play(); };
    keyHandler = e => { if (e.key === 'Enter' && !typing(e)) play(); };
  };
  const play = () => {
    const pool = unitsOf(set, key);
    if (pool.length < 2) { toast('Mindestens 2 Karten nötig'); return; }
    let end = performance.now() + 60e3, score = 0, combo = 0, right = 0, wrong = 0, q = null, raf, bag = [];
    const missed = new Map();
    const nextQ = () => {
      if (!bag.length) bag = shuffle(pool);
      const { card: c, d: dir } = bag.pop(); const x = qa(set, c, dir); const truth = Math.random() < .5;
      const d = distractors(set, c, x.d, 1)[0];
      q = { c, x, truth: truth || !d, shown: truth || !d ? x.answer : d };
      $('[data-pair]', app).innerHTML = `${x.pImg ? picHtml(c, set, 'small') : ''}<div class="a">${esc(x.prompt)}</div><div class="eq">=</div><div class="b">${esc(q.shown)}</div>`;
    };
    app.innerHTML = modeHead(set, 'Blitzrunde', `<span class="timer" data-timer>60</span>`) + `
      <div class="progress"><span data-score>0 Punkte</span><div class="bar"><i class="p" data-tbar style="width:100%"></i></div><span data-combo></span></div>
      <div class="qcard blitz-pair" data-pair style="min-height:200px;display:grid;place-content:center"></div>
      <div class="sort-btns"><button class="btn no" data-a="0">✗ Falsch <kbd>←</kbd></button><button class="btn yes" data-a="1">✓ Richtig <kbd>→</kbd></button></div>`;
    nextQ();
    const tick = () => {
      const left = end - performance.now();
      if (left <= 0) return over();
      $('[data-timer]', app).textContent = Math.ceil(left / 1000); $('[data-tbar]', app).style.width = (left / 600) + '%';
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    cleanupFns.push(() => cancelAnimationFrame(raf));
    const answer = yes => {
      const ok = yes === q.truth; const box = $('[data-pair]', app);
      box.classList.remove('blitz-flash-ok', 'blitz-flash-bad'); void box.offsetWidth;
      box.classList.add(ok ? 'blitz-flash-ok' : 'blitz-flash-bad');
      if (ok) { right++; combo++; score += 1 + Math.floor(combo / 5); }
      else { wrong++; combo = 0; end -= 2000; missed.set(q.c.id, q.c); }
      // geratene Treffer sagen wenig, Fehler schon
      if (ok) logAnswer(); else record(q.c, q.x.d, false);
      $('[data-score]', app).textContent = `${score} Punkte`; $('[data-combo]', app).textContent = combo >= 5 ? `🔥 ×${1 + Math.floor(combo / 5)}` : '';
      nextQ();
    };
    const over = () => {
      cancelAnimationFrame(raf); keyHandler = null;
      const rec = score > best(); if (rec) Store.data.stats.best[bestKey('blitz', set)] = score; Store.save();
      app.innerHTML = modeHead(set, 'Blitzrunde') + `<div class="qcard center stack"><div class="celebrate">${rec ? '🏆' : '⚡'}</div>
        <h2 style="margin:0">${score} Punkte</h2><p class="muted">${right} richtig · ${wrong} falsch${rec ? ' · Neuer Rekord!' : ` · Rekord: ${best()}`}</p>
        ${missed.size ? `<ul class="term-list" style="text-align:left">${[...missed.values()].map(c => `<li><div class="t">${esc(c.a)}</div><div class="d">${esc(c.b)}</div><div></div></li>`).join('')}</ul>` : ''}
        <div class="row" style="justify-content:center"><button class="btn primary" data-act="go">Nochmal <kbd>Enter</kbd></button><a class="btn" href="#/set/${esc(set.id)}">Zurück zum Set</a></div></div>`;
      app.onclick = e => { if (e.target.closest('[data-act=go]')) play(); };
      later(() => { keyHandler = e => { if (e.key === 'Enter') play(); }; }, 600);
    };
    app.onclick = e => { const b = e.target.closest('[data-a]'); if (b) answer(b.dataset.a === '1'); };
    keyHandler = e => { if (e.key === 'ArrowRight') { e.preventDefault(); answer(true); } if (e.key === 'ArrowLeft') { e.preventDefault(); answer(false); } };
  };
  intro();
}

/* ---------- Diktat: hören & schreiben ---------- */
function viewSpell(set) {
  const key = 'spell';
  const head = (extra = '') => modeHead(set, 'Diktat', `${dirSelect(set)}${starFilter(set, key)}${extra}`);
  if (!TTS.ok) { app.innerHTML = head() + '<p class="panel">Dein Browser unterstützt keine Sprachausgabe.</p>'; bindDir(set); return; }
  let cards = shuffle(unitsOf(set, key)); let i = 0, right = 0; const wrong = [];
  const render = () => {
    if (i >= cards.length) return done();
    const u = cards[i], c = u.card; const q = qa(set, c, u.d);
    if (!q.al || q.al === 'la') {
      app.innerHTML = head() + `<p class="panel">Für die Antwortseite („${esc(q.aside)}“) ist keine Sprache mit Stimme eingestellt. <a href="#/edit/${esc(homeSet(set, c).id)}">Sprache im Set festlegen</a> oder oben die Richtung wechseln.</p>`;
      bindDir(set); bindStar(set, key); return;
    }
    let answered = false;
    app.innerHTML = head() + `<div class="progress"><span>${i + 1}/${cards.length}</span><div class="bar"><i class="p" style="width:${i / cards.length * 100}%"></i></div><span>${right} ✓</span></div>
      <div class="qcard">
        <div class="center"><button class="btn primary" data-act="play" style="min-height:64px;font-size:1.2rem">🔊 Anhören <kbd>Esc</kbd></button>
        <button class="btn" data-act="slow">🐢 Langsam</button></div>
        ${q.pImg ? picHtml(c, set, 'small') : ''}${q.prompt ? `<p class="hint center">Bedeutung: <b>${esc(q.prompt)}</b></p>` : ''}
        <form class="answer-row" data-form autocomplete="off" style="margin-top:12px"><input class="input" data-in autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Was hörst du? (${esc(q.aside)})"><button class="btn primary">OK</button></form>
        ${charBar(q.al)}
        <div data-fb></div>
      </div>`;
    bindDir(set); bindStar(set, key);
    const input = $('[data-in]', app); input.focus(); bindChars(input);
    const play = slow => { const r = S().ttsRate; if (slow) S().ttsRate = .6; TTS.speak(q.answer, q.al); S().ttsRate = r; };
    later(() => play(false), 250);
    $('[data-form]', app).onsubmit = e => {
      e.preventDefault();
      if (answered) return next();
      answered = true; const res = check(q, input.value); input.disabled = true; record(c, u.d, res.ok);
      if (res.ok) right++; else wrong.push(u);
      $('[data-fb]', app).innerHTML = feedbackHtml(res, q.answer, input.value) + `<div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn primary" data-act="next">Weiter <kbd>Enter</kbd></button></div>`;
      $('[data-act=next]', app).focus();
      Store.save();
      if (res.ok && res.kind === 'exact') later(next, S().advanceMs + 300);
    };
    app.onclick = e => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'play') play(false); if (a === 'slow') play(true); if (a === 'next') next();
    };
    keyHandler = e => { if (e.key === 'Escape') { e.preventDefault(); play(false); } };
  };
  const next = () => { timers.forEach(clearTimeout); timers = []; i++; render(); };
  const done = () => {
    app.innerHTML = head() + `<div class="qcard center stack"><div class="celebrate">🎧</div><h2 style="margin:0">${right} von ${cards.length} richtig geschrieben</h2>
      <div class="row" style="justify-content:center">${wrong.length ? `<button class="btn primary" data-act="wrong">Die ${wrong.length} Fehler nochmal</button>` : ''}<button class="btn" data-act="all">Alle nochmal</button></div></div>`;
    bindDir(set); bindStar(set, key);
    app.onclick = e => {
      const a = e.target.closest('[data-act]')?.dataset.act;
      if (a === 'wrong') { cards = shuffle(wrong.splice(0)); i = 0; right = 0; render(); }
      if (a === 'all') { cards = shuffle(unitsOf(set, key)); wrong.length = 0; i = 0; right = 0; render(); }
    };
  };
  if (!cards.length) { app.innerHTML = head() + '<p>Keine Karten.</p>'; return; }
  render();
}

/* ---------- Hörmodus: Wort – Pause – Übersetzung ---------- */
function viewListen(set) {
  const key = 'listen', ui = Store.data.ui;
  let units = unitsOf(set, key), i = 0, run = 0, playing = false, lock = null;
  const voice = l => TTS.ok && l && l !== 'la';
  const wait = ms => new Promise(r => later(r, ms));
  // onend bleibt in manchen Browsern aus → Obergrenze nach Textlänge
  const say = (text, lang) => new Promise(res => {
    const t = String(text).replace(/\([^)]*\)/g, '').trim();
    if (!t) return res();
    if (!voice(lang)) return later(res, 1500);
    const u = TTS.make(t, lang); let fin = false; const end = () => { if (!fin) { fin = true; res(); } };
    u.onend = u.onerror = end; later(end, 2500 + t.length * 220 / S().ttsRate);
    speechSynthesis.speak(u);
  });
  const keepOn = async on => { try { if (on) lock = await navigator.wakeLock?.request('screen'); else { await lock?.release(); lock = null; } } catch (e) { /* nicht unterstützt */ } };
  const stop = () => { run++; playing = false; if (TTS.ok) speechSynthesis.cancel(); keepOn(false); };
  const draw = (open = false) => {
    const { card, d } = units[i], q = qa(set, card, d);
    app.innerHTML = modeHead(set, 'Hörmodus', `${dirSelect(set)}${starFilter(set, key)}`) + `
      <div class="progress"><span>${i + 1}/${units.length}</span><div class="bar"><i class="p" style="width:${(i + 1) / units.length * 100}%"></i></div></div>
      <div class="qcard center listen">${q.pImg ? picHtml(card, set, 'small') : ''}<div class="a">${esc(promptText(q))}</div><div class="b" ${open ? '' : 'style="visibility:hidden"'}>${esc(q.answer)}</div></div>
      <div class="flash-ctrl"><button class="btn" data-act="prev" aria-label="Zurück">⏮</button><button class="btn primary" data-act="play" style="min-width:130px">${playing ? '⏸ Pause' : '▶︎ Abspielen'}</button><button class="btn" data-act="next" aria-label="Weiter">⏭</button></div>
      <div class="row" style="justify-content:center;margin-top:16px">
        <label class="small">Pause zum Mitdenken <select class="input" data-gap style="width:auto">${[1, 2, 3, 5, 8].map(x => `<option value="${x}" ${(+ui.listenGap || 3) === x ? 'selected' : ''}>${x} s</option>`).join('')}</select></label>
        <label class="check small"><input type="checkbox" data-twice ${ui.listenTwice ? 'checked' : ''}> Lösung zweimal</label>
      </div>
      <p class="hint center">${voice(q.pl) || voice(q.al) ? 'Lass den Bildschirm an: Gesperrte Handys stoppen die Sprachausgabe.' : 'Für dieses Set ist keine Sprache mit Stimme eingestellt, du siehst nur den Text.'}</p>`;
    bindDir(set); bindStar(set, key);
    $('[data-gap]', app).onchange = e => { ui.listenGap = +e.target.value; Store.save(); };
    $('[data-twice]', app).onchange = e => { ui.listenTwice = e.target.checked; Store.save(); };
    return q;
  };
  const play = async () => {
    const me = ++run; playing = true; keepOn(true);
    while (me === run) {
      const q = draw();
      await say(q.prompt, q.pl); if (me !== run) return;
      await wait((+ui.listenGap || 3) * 1000); if (me !== run) return;
      draw(true);
      await say(q.answer, q.al); if (me !== run) return;
      if (ui.listenTwice) { await wait(700); if (me !== run) return; await say(q.answer, q.al); if (me !== run) return; }
      await wait(1000); if (me !== run) return;
      i++; if (i >= units.length) { i = 0; units = shuffle(units); }
    }
  };
  const step = n => { const was = playing; stop(); i = (i + n + units.length) % units.length; if (was) play(); else draw(); };
  const toggle = () => { if (playing) { stop(); draw(true); } else play(); };
  if (!units.length) { app.innerHTML = modeHead(set, 'Hörmodus') + '<p>Keine Karten.</p>'; return; }
  app.onclick = e => { const a = e.target.closest('[data-act]')?.dataset.act; if (a === 'play') toggle(); if (a === 'next') step(1); if (a === 'prev') step(-1); };
  keyHandler = e => { if (typing(e)) return; if (e.key === ' ') { e.preventDefault(); toggle(); } if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); };
  cleanupFns.push(stop);
  draw();
}

/* ---------- Beschriften: die genannte Stelle im Bild antippen ---------- */
function viewLabel(set) {
  const all = set.cards.filter(c => c.pin && c.a.trim());
  if (!all.length) { app.innerHTML = modeHead(set, 'Beschriften') + '<p>Kein beschriftetes Bild in diesem Set.</p>'; return; }
  let queue = shuffle(all).sort((x, y) => x.img.localeCompare(y.img)), right = 0, done = new Set(), missed = new Set();
  const next = () => {
    if (!queue.length) return over();
    const c = queue[0], sib = homeSet(set, c).cards.filter(x => x.img === c.img && x.pin); let locked = false;
    app.innerHTML = modeHead(set, 'Beschriften') + `<div class="progress"><span>${done.size}/${all.length}</span><div class="bar"><i class="m" style="width:${done.size / all.length * 100}%"></i></div></div>
      <div class="qcard"><div class="qlabel">Tippe auf die Stelle</div><div class="prompt"><span class="txt">${esc(c.a)}</span>${sayBtn(c.a, homeSet(set, c).langA)}</div>
      <div class="pic edit"><span><img data-img="${esc(c.img)}" alt="">${sib.map((x, k) => `<button class="dot tap" data-k="${k}" style="${pinStyle(x.pin)}" aria-label="Stelle ${k + 1}"></button>`).join('')}</span></div><div data-fb></div></div>`;
    app.onclick = e => {
      if (e.target.closest('[data-act=next]')) return next();
      const b = e.target.closest('[data-k]'); if (!b || locked) return; locked = true;
      const hit = sib[+b.dataset.k], ok = hit === c; record(c, 'b', ok);
      queue.shift(); b.classList.add(ok ? 'good' : 'bad');
      if (ok) { done.add(c); if (!missed.has(c)) right++; Store.save(); return later(next, S().advanceMs); }
      missed.add(c); queue.splice(Math.min(queue.length, 2), 0, c); Store.save();
      $(`[data-k="${sib.indexOf(c)}"]`, app).classList.add('good');
      $('[data-fb]', app).innerHTML = `<div class="feedback bad">✗ Das ist: <span class="sol">${esc(hit.a)}</span>Die gesuchte Stelle ist grün.</div>${answerExtra({ card: c }, set)}<div class="row" style="margin-top:12px;justify-content:flex-end"><button class="btn primary" data-act="next">Weiter <kbd>Enter</kbd></button></div>`;
      $('[data-act=next]', app).focus();
    };
  };
  const over = () => {
    app.innerHTML = modeHead(set, 'Beschriften') + `<div class="qcard center stack"><div class="celebrate">${right === all.length ? '🏆' : '📍'}</div><h2 style="margin:0">${right} von ${all.length} auf Anhieb gefunden</h2>
      <div class="row" style="justify-content:center"><button class="btn primary" data-act="again">Nochmal</button><a class="btn" href="#/set/${esc(set.id)}">Zurück</a></div></div>`;
    app.onclick = e => { if (e.target.closest('[data-act=again]')) route(); };
  };
  next();
}

/* ---------- Einstellungen & Backup ---------- */
async function makeBackup() {
  const { v, sets, folders, stats, settings } = Store.data; const images = {};
  const toUrl = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
  for (const id of new Set(sets.flatMap(s => s.cards.map(c => c.img)).filter(Boolean))) {
    const rec = await Img.run('readonly', st => st.get(id)); if (rec) images[id] = await toUrl(rec.blob);
  }
  return { app: 'vokabelblitz', v, sets, folders, stats, settings, images };
}
async function restoreBackup(d) {
  if (!d || !Array.isArray(d.sets)) throw new Error('kein Vokabelblitz-Backup');
  // Erst fragen, dann schreiben: Vorhandenes wird nie ungefragt ersetzt
  Store.sync();
  const core = x => { const { used, updated, created, ...rest } = x; return rest; };
  const incoming = d.sets.filter(x => x && Array.isArray(x.cards)).map(cleanSet), folders = (Array.isArray(d.folders) ? d.folders : []).map(cleanFolder);
  const clash = incoming.filter(x => { const have = realSet(x.id); return have && !same(core(cleanSet(have)), core(x)); });
  const clashF = folders.filter(f => { const have = getFolder(f.id); return have && !same(cleanFolder(have), f); });
  const settings = isObj(d.settings) ? cleanSettings(d.settings) : null, differ = settings && !same(settings, cleanSettings(S()));
  const untouched = same(cleanSettings(S()), DEFAULT_SETTINGS);
  let answer = { replace: false, settings: differ && untouched };
  if (clash.length || clashF.length || (differ && !untouched)) {
    answer = await restoreDialog(clash, clashF, differ && !untouched); if (!answer) return null;
    if (differ && untouched) answer.settings = true;
  }
  let added = 0, replaced = 0, kept = 0, pics = 0;
  for (const [id, url] of Object.entries(d.images && typeof d.images === 'object' ? d.images : {})) {
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(String(url)); if (!m || cleanRef(id) !== id || !id) continue;
    await Img.put(id, new Blob([Uint8Array.from(atob(m[2]), ch => ch.charCodeAt(0))], { type: m[1] })); pics++;
  }
  for (const f of folders) {
    const have = getFolder(f.id); if (have) { if (answer.replace) Object.assign(have, f); } else Store.data.folders.push(f);
  }
  for (const set of incoming) {
    if (set.folder && !getFolder(set.folder)) set.folder = '';
    const idx = Store.data.sets.findIndex(s => s.id === set.id);
    if (idx >= 0) { if (!clash.includes(set)) continue; if (answer.replace) { Store.data.sets[idx] = set; replaced++; } else kept++; } else { Store.data.sets.push(set); added++; }
  }
  if (d.stats) for (const k of ['days', 'newIntro', 'best']) Store.data.stats[k] = { ...cleanCounts(d.stats[k]), ...Store.data.stats[k] };
  if (answer.settings) Object.assign(Store.data.settings, settings);
  Store.save(); return { added, replaced, kept, pics, settings: !!answer.settings };
}
// Rückfrage beim Einspielen: { replace, settings } oder null bei Abbruch
function restoreDialog(sets, folders, askSettings) {
  const day = t => (t ? new Date(t).toLocaleDateString('de-DE', { day: 'numeric', month: 'short', year: 'numeric' }) : 'unbekannt');
  const seen = s => Math.max(s.used || 0, s.updated || 0, ...s.cards.flatMap(c => [c.p.a.srs?.last || 0, c.p.b.srs?.last || 0]));
  const some = sets.length + folders.length > 0;
  return new Promise(res => {
    const dlg = document.createElement('dialog'); dlg.className = 'dlg'; let out = null;
    dlg.innerHTML = `<h2 style="margin-top:0">Backup einspielen</h2><div class="stack">
      ${some ? `<p style="margin:0">Hiervon gibt es auf diesem Gerät schon einen anderen Stand:</p>
      <ul class="small" style="margin:0;padding-left:20px;max-height:40vh;overflow:auto">${sets.map(s => `<li><b>${esc(s.title)}</b><br><span class="muted">hier: ${plural(realSet(s.id).cards.length, 'Karte', 'Karten')}, zuletzt ${day(seen(realSet(s.id)))} · Backup: ${plural(s.cards.length, 'Karte', 'Karten')}, zuletzt ${day(seen(s))}</span></li>`).join('')}${folders.map(f => `<li>📁 <b>${esc(f.name)}</b> <span class="muted">(Ordnername oder Prüfungsdatum)</span></li>`).join('')}</ul>
      <p class="small muted" style="margin:0">Beim Ersetzen gehen die Karten und der Lernstand auf diesem Gerät für diese Sets verloren. Neue Sets aus dem Backup kommen in jedem Fall dazu.</p>` : ''}
      ${askSettings ? '<label class="check"><input type="checkbox" data-set> Auch die Einstellungen aus dem Backup übernehmen</label>' : ''}
      ${some ? '<button class="btn primary wide" data-x="keep">Hiesigen Stand behalten</button><button class="btn danger wide" data-x="replace">Durch Backup ersetzen</button>' : '<button class="btn primary wide" data-x="keep">Einspielen</button>'}
      <button class="btn ghost wide" data-x="cancel">Abbrechen</button></div>`;
    dlg.onclick = e => {
      const x = e.target.closest('[data-x]')?.dataset.x; if (!x) return;
      if (x !== 'cancel') out = { replace: x === 'replace', settings: !!$('[data-set]', dlg)?.checked };
      dlg.close();
    };
    dlg.onclose = () => { dlg.remove(); res(out); };
    cleanupFns.push(() => { if (dlg.open) dlg.close(); });
    document.body.appendChild(dlg); dlg.showModal();
  });
}
function viewSettings() {
  const s = S();
  const voices = TTS.voices.length;
  app.innerHTML = `<a href="#/" class="small">← Start</a><h1>Einstellungen</h1>
    <div class="panel stack">
      <label class="field"><span>Neue Karten pro Tag (Langzeit-Wiederholung)</span><input class="input" type="number" min="0" max="500" data-s="newPerDay" value="${s.newPerDay}"></label>
      <label class="field"><span>Karten pro Lernrunde</span><input class="input" type="number" min="3" max="30" data-s="roundSize" value="${s.roundSize}"></label>
      <label class="field"><span>Pause nach richtiger Antwort: <b data-adv>${s.advanceMs} ms</b></span><input type="range" min="0" max="2000" step="50" data-s="advanceMs" value="${s.advanceMs}" style="width:100%"></label>
      <label class="check"><input type="checkbox" data-s="typos" ${s.typos ? 'checked' : ''}> Kleine Tippfehler als richtig werten</label>
      <label class="check"><input type="checkbox" data-s="retype" ${s.retype ? 'checked' : ''}> Falsche Antworten im Lernmodus abtippen lassen</label>
      <label class="check"><input type="checkbox" data-s="autoSpeak" ${s.autoSpeak ? 'checked' : ''}> Begriffe automatisch vorlesen</label>
      <label class="field"><span>Sprechtempo: <b data-rate>${s.ttsRate}</b></span><input type="range" min="0.5" max="1.5" step="0.05" data-s="ttsRate" value="${s.ttsRate}" style="width:100%"></label>
      <p class="small muted" style="margin:0">${TTS.ok ? `${voices} Systemstimmen gefunden. Weitere (auch offline nutzbare) Stimmen installierst du auf dem Mac unter Systemeinstellungen → Bedienungshilfen → Gesprochene Inhalte, auf dem iPhone unter Bedienungshilfen → Gesprochene Inhalte → Stimmen.` : 'Dieser Browser unterstützt keine Sprachausgabe.'}</p>
    </div>
    <h2>Backup</h2>
    <div class="panel stack">
      <p class="small muted" style="margin:0">Deine Daten liegen nur in diesem Browser. Exportiere regelmäßig ein Backup – damit kannst du auch auf ein anderes Gerät umziehen.</p>
      <div class="row">
        <button class="btn primary" data-act="backup">⤓ Backup exportieren</button>
        <label class="btn">⤒ Backup importieren<input type="file" accept=".json,application/json" data-file hidden></label>
      </div>
      <p class="small muted" style="margin:0" data-persist></p>
    </div>
    <h2>Gefahrenzone</h2>
    <div class="panel"><button class="btn danger" data-act="wipe">Alle Daten löschen</button></div>
    <p class="small muted" style="margin-top:24px">Tastenkürzel: überall <kbd>Enter</kbd> = weiter; Multiple Choice <kbd>1</kbd>–<kbd>4</kbd>; Karteikarten <kbd>Leertaste</kbd>/<kbd>←</kbd>/<kbd>→</kbd>; Wiederholung <kbd>1</kbd>–<kbd>4</kbd> zum Bewerten; Startseite <kbd>N</kbd> = neues Set.</p>`;
  if (navigator.storage?.persisted) navigator.storage.persisted().then(p => {
    $('[data-persist]', app) && ($('[data-persist]', app).textContent = p ? '✓ Der Browser hat dauerhaften Speicher zugesagt.' : 'Hinweis: Der Browser kann die Daten bei Speichermangel löschen. Als App installieren (Teilen → Zum Home-Bildschirm) und Backups helfen.');
  });
  app.oninput = e => {
    const k = e.target.dataset.s; if (!k) return;
    const t = e.target, v = cleanSetting(k, t.type === 'checkbox' ? t.checked : t.value);
    // leer oder beim Tippen noch außerhalb des Bereichs: letzter gültiger Wert bleibt
    if (v === undefined || (t.type === 'number' && +t.value !== v)) return;
    s[k] = v;
    if (k === 'advanceMs') $('[data-adv]', app).textContent = t.value + ' ms';
    if (k === 'ttsRate') $('[data-rate]', app).textContent = t.value;
    Store.save();
  };
  app.onchange = e => {
    if (e.target.dataset.s && e.target.type === 'checkbox') app.oninput(e);
    if (e.target.dataset.s && e.target.type === 'number') {
      const k = e.target.dataset.s, v = cleanSetting(k, e.target.value);
      if (v !== undefined && v !== s[k]) { s[k] = v; Store.save(); }
      e.target.value = s[k];
    }
    if (e.target.matches('[data-file]')) {
      const f = e.target.files[0]; if (!f) return;
      f.text().then(txt => {
        return restoreBackup(JSON.parse(txt)).then(r => {
          if (!r) return toast('Nichts geändert');
          if (location.hash === '#/settings') route();
          toast([`${plural(r.added, 'Set', 'Sets')} hinzugefügt`, r.replaced && `${r.replaced} ersetzt`, r.kept && `${r.kept} behalten`, r.pics && plural(r.pics, 'Bild', 'Bilder'), r.settings && 'Einstellungen übernommen'].filter(Boolean).join(', '), 3500);
        });
      }).catch(err => toast('Import fehlgeschlagen: ' + err.message, 4000));
      e.target.value = '';
    }
  };
  app.onclick = e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'backup') makeBackup().then(d => download(`vokabelblitz-backup-${today()}.json`, JSON.stringify(d), 'application/json'), () => toast('Backup fehlgeschlagen – Bilder nicht lesbar', 4000));
    if (a === 'wipe' && confirm('Wirklich ALLE Sets und Fortschritte löschen? Das lässt sich nicht rückgängig machen.') && confirm('Ganz sicher? Ohne Backup sind die Daten weg.')) {
      for (const x of ['', '.bak', '.defekt']) localStorage.removeItem(Store.key + x);
      Img.run('readwrite', st => { st.clear(); }).catch(() => {}); Store.load(); Store.data.sets = []; Store.save(); location.hash = '#/';
    }
  };
}

/* ---------- Start ---------- */
Store.load();
TTS.init();
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
updateBadge();
Img.tidy().catch(() => {});
setInterval(updateBadge, 60e3);
route();
