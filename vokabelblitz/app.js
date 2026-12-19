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
const Store = {
  key: 'vokabelblitz.v1',
  data: null,
  load() {
    try { this.data = JSON.parse(localStorage.getItem(this.key)); } catch (e) { this.data = null; }
    if (!this.data || !Array.isArray(this.data.sets)) this.data = { sets: [sampleSet()], stats: {}, ui: {} };
    this.data.settings = { ...DEFAULT_SETTINGS, ...(this.data.settings || {}) };
    this.data.stats = { days: {}, newIntro: {}, best: {}, ...(this.data.stats || {}) };
    this.data.ui = this.data.ui || {};
  },
  save() {
    try { localStorage.setItem(this.key, JSON.stringify(this.data)); }
    catch (e) { toast('Speichern fehlgeschlagen – Speicher voll? Bitte Backup exportieren.', 5000); }
    updateBadge();
  },
};
const S = () => Store.data.settings;
const getSet = id => Store.data.sets.find(s => s.id === id);

function makeCard(a, b) { return { id: uid(), a: String(a ?? '').trim(), b: String(b ?? '').trim(), star: false, learn: 0, srs: null }; }
// Fremde Daten (Backup-Import): nur bekannte Felder mit sauberen Werten übernehmen – sonst ließe sich HTML/Code einschleusen
const cleanId = v => String(v ?? '').replace(/[^a-z0-9]/gi, '').slice(0, 40) || uid();
const cleanNum = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
function cleanCard(c) {
  const s = c?.srs && typeof c.srs === 'object' ? c.srs : null;
  return { ...makeCard(c?.a, c?.b), id: cleanId(c?.id), star: !!c?.star, learn: Math.min(2, Math.max(0, c?.learn | 0)),
    srs: s ? { reps: cleanNum(s.reps), ivl: cleanNum(s.ivl), ease: cleanNum(s.ease, 2.5), lapses: cleanNum(s.lapses), due: cleanNum(s.due) } : null };
}
function cleanSet(s) {
  return { id: cleanId(s?.id), title: String(s?.title ?? '').slice(0, 300), desc: String(s?.desc ?? '').slice(0, 2000),
    langA: String(s?.langA ?? '').slice(0, 20), langB: String(s?.langB ?? '').slice(0, 20), dir: s?.dir in DIRS ? s.dir : 'a',
    created: cleanNum(s?.created, Date.now()), updated: cleanNum(s?.updated, Date.now()), cards: (Array.isArray(s?.cards) ? s.cards : []).map(cleanCard) };
}
const cleanCounts = o => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, v]) => /^[\w:-]{1,60}$/.test(k) && Number.isFinite(+v)).map(([k, v]) => [k, +v]));
function sampleSet() {
  const words = [
    ['the decision', 'die Entscheidung'], ['to improve', 'verbessern'], ['reliable', 'zuverlässig'], ['the knowledge', 'das Wissen'],
    ['to achieve', 'erreichen'], ['the advantage', 'der Vorteil'], ['however', 'jedoch'], ['to suggest', 'vorschlagen'],
    ['the environment', 'die Umwelt'], ['sufficient', 'ausreichend'], ['to avoid', 'vermeiden'], ['the requirement', 'die Anforderung'],
  ];
  return { id: uid(), title: 'Beispiel: Englisch Grundwortschatz', desc: 'Zum Ausprobieren – kann gelöscht werden.', langA: 'en-GB', langB: 'de-DE', dir: 'a', created: Date.now(), updated: Date.now(), cards: words.map(w => makeCard(...w)) };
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
    const u = new SpeechSynthesisUtterance(String(text).replace(/\([^)]*\)/g, ''));
    u.lang = lang; const v = this.voiceFor(lang); if (v) u.voice = v;
    u.rate = S().ttsRate;
    speechSynthesis.speak(u); return true;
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
function lev(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length; if (!m || !n) return m || n;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
function grade(input, correct) {
  const u = clean(input);
  if (!u) return { ok: false, kind: 'empty' };
  const vs = variants(correct);
  if (vs.includes(u)) return { ok: true, kind: 'exact' };
  const parts = u.split(/[,;/|]/).map(p => p.trim()).filter(Boolean);
  if (parts.length > 1 && parts.every(p => vs.includes(p))) return { ok: true, kind: 'exact' };
  const fu = fold(u);
  if (vs.some(v => fold(v) === fu)) return { ok: true, kind: 'accent' };
  if (S().typos) {
    for (const v of vs) {
      const fv = fold(v), tol = fv.length < 4 ? 0 : fv.length < 8 ? 1 : 2;
      if (lev(fu, fv) <= tol) return { ok: true, kind: 'typo' };
    }
  }
  return { ok: false, kind: 'wrong' };
}
const gradeNote = { accent: 'Richtig – achte auf Akzente/Umlaute.', typo: 'Richtig – mit kleinem Tippfehler.' };

/* ---------- Abfragerichtung ---------- */
const DIRS = { a: 'Begriff → Definition', b: 'Definition → Begriff', mix: 'Gemischt' };
// set.dir: 'a' = Begriff wird gezeigt, Antwort ist Definition; 'b' = umgekehrt; 'mix' = zufällig
function qa(set, card, forceDir) {
  let d = forceDir || set.dir || 'a';
  if (d === 'mix') d = Math.random() < .5 ? 'a' : 'b';
  return d === 'a'
    ? { d, prompt: card.a, answer: card.b, pl: set.langA, al: set.langB, pside: sideName(set, 'a'), aside: sideName(set, 'b') }
    : { d, prompt: card.b, answer: card.a, pl: set.langB, al: set.langA, pside: sideName(set, 'b'), aside: sideName(set, 'a') };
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
  const key = d === 'a' ? 'b' : 'a';
  const right = clean(card[key]); const seen = new Set([right]); const out = [];
  for (const c of shuffle(set.cards)) {
    const v = c[key]; const cv = clean(v);
    if (c.id === card.id || !cv || seen.has(cv)) continue;
    seen.add(cv); out.push(v); if (out.length >= n) break;
  }
  return out;
}

/* ---------- Spaced Repetition (vereinfachtes SM-2) ---------- */
function schedule(card, g, now = Date.now()) {
  const s = { reps: 0, ivl: 0, ease: 2.5, lapses: 0, due: 0, ...(card.srs || {}) };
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
function dueCards(sets) {
  const now = Date.now(); const due = [], fresh = [];
  for (const set of sets) for (const card of set.cards) {
    if (card.srs) { if (card.srs.due <= now) due.push({ set, card }); }
    else fresh.push({ set, card });
  }
  return { due, fresh };
}
function newLeft() { return Math.max(0, S().newPerDay - (Store.data.stats.newIntro[today()] || 0)); }
function updateBadge() {
  const b = $('#dueBadge'); if (!b || !Store.data) return;
  const { due, fresh } = dueCards(Store.data.sets);
  const n = due.length + Math.min(fresh.length, newLeft());
  b.hidden = !n; b.textContent = n;
}
// Karte gilt nach "Lernen" als bekannt → in die Langzeitwiederholung übernehmen
function graduate(card) { if (!card.srs) card.srs = schedule(card, 3); }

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
  if (['set', 'flash', 'learn', 'test', 'match', 'spell', 'blitz'].includes(view) && !set) { location.hash = '#/'; return; }
  switch (view) {
    case 'set': return viewSet(set);
    case 'edit': return viewEdit(id === 'new' ? null : getSet(id));
    case 'flash': return viewFlash(set);
    case 'learn': return viewLearn(set);
    case 'test': return viewTest(set);
    case 'match': return viewMatch(set);
    case 'spell': return viewSpell(set);
    case 'blitz': return viewBlitz(set);
    case 'review': return viewReview(id ? getSet(id) : null);
    case 'settings': return viewSettings();
    default: return viewHome();
  }
}
window.addEventListener('hashchange', route);

/* ---------- Startseite ---------- */
function setStats(set) {
  const n = set.cards.length;
  const m = set.cards.filter(c => c.learn >= 2).length, f = set.cards.filter(c => c.learn === 1).length;
  const now = Date.now(); const due = set.cards.filter(c => c.srs && c.srs.due <= now).length;
  return { n, m, f, due };
}
function bar(set) {
  const { n, m, f } = setStats(set);
  return `<div class="bar" title="${m} gemeistert, ${f} vertraut"><i class="m" style="width:${n ? m / n * 100 : 0}%"></i><i class="f" style="width:${n ? f / n * 100 : 0}%"></i></div>`;
}
function viewHome() {
  const sets = Store.data.sets.slice().sort((a, b) => (b.used || b.updated) - (a.used || a.updated));
  const { due, fresh } = dueCards(sets);
  const nNew = Math.min(fresh.length, newLeft());
  const total = sets.reduce((n, s) => n + s.cards.length, 0);
  const st = streak(); const todayCount = Store.data.stats.days[today()] || 0;
  app.innerHTML = `
    <div class="hero">
      <div class="stat"><b>${st} 🔥</b><span>Tage in Folge</span></div>
      <div class="stat"><b>${todayCount}</b><span>Antworten heute</span></div>
      <div class="stat"><b>${total}</b><span>Karten gesamt</span></div>
    </div>
    ${due.length + nNew ? `<div class="review-cta"><p><b>${[due.length ? `${plural(due.length, 'Karte', 'Karten')} fällig` : '', nNew ? `${nNew} neue ${nNew === 1 ? 'Karte' : 'Karten'}` : ''].filter(Boolean).join(' · ')}</b><br><span class="small">Langzeitwiederholung über alle Sets</span></p><a class="btn" href="#/review">Jetzt wiederholen</a></div>` : ''}
    <div class="row" style="margin-bottom:12px">
      <h1 style="margin:0">Deine Sets</h1><span class="spacer"></span>
      <a class="btn primary" href="#/edit/new">+ Neues Set</a>
    </div>
    ${sets.length > 5 ? `<input class="search" type="search" placeholder="Sets durchsuchen…" data-search style="margin-bottom:12px">` : ''}
    <div class="set-list">
      ${sets.map(s => `<a class="set-card" href="#/set/${esc(s.id)}" data-title="${esc(s.title.toLowerCase())}">
          <h3>${esc(s.title)}</h3>
          <p class="muted small" style="margin:0 0 10px">${plural(s.cards.length, 'Begriff', 'Begriffe')}${setStats(s).due ? ` · <b style="color:var(--bad)">${setStats(s).due} fällig</b>` : ''}</p>
          ${bar(s)}
        </a>`).join('') || `<p class="muted">Noch keine Sets. Lege eines an oder importiere deine Quizlet-Vokabeln.</p>`}
    </div>
    <p class="muted small" style="margin-top:28px">Alles wird nur auf diesem Gerät gespeichert. Mach ab und zu ein Backup unter ⚙︎ Einstellungen.</p>`;
  const search = $('[data-search]', app);
  if (search) search.oninput = () => { const q = search.value.toLowerCase(); $$('.set-card', app).forEach(c => c.hidden = !c.dataset.title.includes(q)); };
  keyHandler = e => { if (e.key === 'n' && !typing(e)) location.hash = '#/edit/new'; };
}

/* ---------- Set-Übersicht ---------- */
function viewSet(set) {
  const { n, m, f, due } = setStats(set);
  const fresh = set.cards.filter(c => !c.srs).length;
  const modes = [
    ['flash', '🃏', 'Karteikarten', 'Umdrehen & sortieren'],
    ['learn', '🎯', 'Lernen', 'Adaptiv bis alles sitzt'],
    ['review', '🧠', 'Langzeit', due ? `${due} fällig` : 'Spaced Repetition'],
    ['test', '📝', 'Test', 'Prüfung simulieren'],
    ['match', '🧩', 'Zuordnen', 'Auf Zeit kombinieren'],
    ['blitz', '⚡', 'Blitzrunde', '60 Sekunden richtig/falsch'],
    ['spell', '🎧', 'Diktat', 'Hören & schreiben'],
  ];
  app.innerHTML = `
    <a href="#/" class="small">← Alle Sets</a>
    <h1>${esc(set.title)}</h1>
    ${set.desc ? `<p class="muted" style="margin-top:0">${esc(set.desc)}</p>` : ''}
    <div class="row small muted">${plural(n, 'Begriff', 'Begriffe')} · <span class="lvl l2"></span>${m} gemeistert · <span class="lvl l1"></span>${f} vertraut · ${fresh} noch nie wiederholt</div>
    <div style="margin-top:8px">${bar(set)}</div>
    ${n ? `<div class="modes">${modes.map(([k, i, t, s]) => `<a class="mode" href="#/${k}/${esc(set.id)}"><span class="ico">${i}</span><b>${t}</b><small>${s}</small></a>`).join('')}</div>`
      : `<p class="panel">Dieses Set ist noch leer. <a href="#/edit/${esc(set.id)}">Begriffe hinzufügen</a></p>`}
    <div class="row" style="margin-top:14px">
      <a class="btn" href="#/edit/${esc(set.id)}">✏️ Bearbeiten</a>
      <button class="btn" data-act="export">⤓ Exportieren</button>
      <button class="btn" data-act="dup">Duplizieren</button>
      <span class="spacer"></span>
      <button class="btn ghost danger" data-act="reset">Fortschritt zurücksetzen</button>
      <button class="btn ghost danger" data-act="del">Löschen</button>
    </div>
    <h2>Begriffe <span class="muted small">(⭐ = markiert, kann in den Modi gefiltert werden)</span></h2>
    <ul class="term-list">
      ${set.cards.map(c => `<li>
        <div class="t"><span class="lvl ${c.learn >= 2 ? 'l2' : c.learn === 1 ? 'l1' : ''}"></span>${esc(c.a)}</div>
        <div class="d">${esc(c.b)}</div>
        <div class="acts row" style="gap:0;flex-wrap:nowrap">
          ${sayBtn(c.a, set.langA)}
          <button class="icon-btn ${c.star ? 'on' : ''}" data-star="${esc(c.id)}" title="Markieren">${c.star ? '★' : '☆'}</button>
        </div></li>`).join('')}
    </ul>`;
  app.onclick = e => {
    const st = e.target.closest('[data-star]');
    if (st) { const c = set.cards.find(c => c.id === st.dataset.star); c.star = !c.star; Store.save(); st.classList.toggle('on', c.star); st.textContent = c.star ? '★' : '☆'; return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'del' && confirm(`„${set.title}“ wirklich löschen? Das lässt sich nicht rückgängig machen.`)) {
      Store.data.sets = Store.data.sets.filter(s => s !== set); Store.save(); location.hash = '#/';
    }
    if (act === 'reset' && confirm('Lern- und Wiederholungsfortschritt dieses Sets zurücksetzen?')) {
      set.cards.forEach(c => { c.learn = 0; c.srs = null; }); Store.save(); route();
    }
    if (act === 'dup') {
      const copy = { ...JSON.parse(JSON.stringify(set)), id: uid(), title: set.title + ' (Kopie)', created: Date.now(), updated: Date.now() };
      copy.cards = copy.cards.map(c => ({ ...makeCard(c.a, c.b), star: c.star }));
      Store.data.sets.push(copy); Store.save(); location.hash = `#/set/${esc(copy.id)}`;
    }
    if (act === 'export') exportSet(set);
  };
  set.used = Date.now(); Store.save();
}
function exportSet(set) {
  const txt = set.cards.map(c => `${c.a.replace(/[\t\n]/g, ' ')}\t${c.b.replace(/[\t\n]/g, ' ')}`).join('\n');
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
    return i < 0 ? [ch, ''] : [ch.slice(0, i).trim(), ch.slice(i + ts.length).trim()];
  }).filter(([a, b]) => a || b);
}
function viewEdit(set) {
  const isNew = !set;
  const draft = set ? JSON.parse(JSON.stringify(set)) : { id: uid(), title: '', desc: '', langA: '', langB: 'de-DE', dir: 'a', created: Date.now(), cards: [makeCard('', ''), makeCard('', ''), makeCard('', '')] };
  let dirty = false;
  const langOpts = v => LANGS.map(([c, n]) => `<option value="${c}" ${c === v ? 'selected' : ''}>${n}</option>`).join('');
  const rowHtml = (c, i) => `<div class="edit-row" data-id="${esc(c.id)}">
      <span class="num">${i + 1}</span>
      <textarea class="input" rows="1" data-f="a" placeholder="Begriff" aria-label="Begriff">${esc(c.a)}</textarea>
      <textarea class="input" rows="1" data-f="b" placeholder="Definition" aria-label="Definition">${esc(c.b)}</textarea>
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
    <p class="small muted">Tipp: <kbd>Tab</kbd> im letzten Feld legt eine neue Karte an · <kbd>⌘/Strg</kbd>+<kbd>S</kbd> speichert. Mehrere richtige Antworten mit Komma oder „/“ trennen, Optionales in Klammern: „(to) go“.</p>
    <div class="sticky-actions">
      ${isNew ? '' : '<a class="btn" href="#/set/' + draft.id + '">Abbrechen</a>'}
      <button class="btn primary" data-act="save">Speichern</button>
    </div>`;
  const rows = $('[data-rows]', app);
  const autosize = t => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
  const renumber = () => { $$('.edit-row', rows).forEach((r, i) => r.querySelector('.num').textContent = i + 1); $('[data-count]', app).textContent = `(${draft.cards.filter(c => c.a || c.b).length})`; };
  $$('textarea', rows).forEach(autosize); renumber();
  const addRow = (a = '', b = '', focus = true) => {
    const c = makeCard(a, b); draft.cards.push(c);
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
    const cards = draft.cards.map(c => ({ ...c, a: c.a.trim(), b: c.b.trim() })).filter(c => c.a || c.b);
    if (!draft.title.trim()) { toast('Bitte gib einen Titel ein'); $('[data-meta=title]', app).focus(); return; }
    // Lernstand zurücksetzen, wenn sich der Inhalt einer Karte geändert hat
    const old = set ? Object.fromEntries(set.cards.map(c => [c.id, c])) : {};
    for (const c of cards) { const o = old[c.id]; if (o && (o.a !== c.a || o.b !== c.b)) { c.learn = 0; } }
    const result = { ...draft, title: draft.title.trim(), desc: draft.desc.trim(), cards, updated: Date.now() };
    if (isNew) Store.data.sets.push(result); else Object.assign(set, result);
    Store.save(); dirty = false; toast('Gespeichert'); location.hash = `#/set/${esc(result.id)}`;
  };
  app.onclick = e => {
    if (e.target.closest('[data-del]')) {
      const r = e.target.closest('.edit-row'); draft.cards = draft.cards.filter(c => c.id !== r.dataset.id); r.remove(); renumber(); dirty = true; return;
    }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') addRow();
    if (act === 'save') save();
    if (act === 'swapall') {
      draft.cards.forEach(c => { [c.a, c.b] = [c.b, c.a]; });
      [draft.langA, draft.langB] = [draft.langB, draft.langA];
      $('[data-meta=langA]', app).value = draft.langA; $('[data-meta=langB]', app).value = draft.langB;
      $$('.edit-row', rows).forEach(r => { const c = draft.cards.find(c => c.id === r.dataset.id); r.querySelector('[data-f=a]').value = c.a; r.querySelector('[data-f=b]').value = c.b; });
      dirty = true;
    }
    if (act === 'import') {
      let pairs = parseImport($('[data-imp]', app).value, $('[data-ts]', app).value, $('[data-cs]', app).value);
      if (!pairs.length) { toast('Nichts erkannt – Trennzeichen prüfen'); return; }
      if ($('[data-swap]', app).checked) pairs = pairs.map(([a, b]) => [b, a]);
      // leere Startzeilen entfernen
      const empties = draft.cards.filter(c => !c.a && !c.b).map(c => c.id);
      draft.cards = draft.cards.filter(c => !empties.includes(c.id));
      empties.forEach(id => rows.querySelector(`[data-id="${id}"]`)?.remove());
      pairs.forEach(([a, b]) => addRow(a, b, false));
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

/* ---------- gemeinsame Bausteine für Lernmodi ---------- */
function modeHead(set, title, tools = '') {
  return `<header class="mode-head"><a class="back" href="#/set/${esc(set.id)}">←</a><h1>${title}</h1><div class="tools">${tools}</div></header>`;
}
function starFilter(set, key) {
  const has = set.cards.some(c => c.star);
  if (!has) return '';
  const on = Store.data.ui[key + 'Star'];
  return `<label class="check small" title="Nur markierte Karten"><input type="checkbox" data-staronly ${on ? 'checked' : ''}> nur ⭐</label>`;
}
function bindStar(set, key) {
  const cb = $('[data-staronly]', app);
  if (cb) cb.onchange = () => { Store.data.ui[key + 'Star'] = cb.checked; Store.save(); route(); };
}
function poolOf(set, key) {
  const only = Store.data.ui[key + 'Star'] && set.cards.some(c => c.star);
  return set.cards.filter(c => (c.a || c.b) && (!only || c.star));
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
  return `<div class="feedback bad">✗ ${res.kind === 'empty' ? 'Übersprungen.' : 'Nicht ganz.'} Richtig wäre:<span class="sol">${esc(answer)}</span>${given ? `<span class="small">Deine Antwort: <span class="you">${esc(given)}</span></span>` : ''}</div>`;
}
const pick = a => a[Math.floor(Math.random() * a.length)];

/* ---------- Karteikarten ---------- */
function viewFlash(set) {
  const key = 'flash';
  let cards = poolOf(set, key);
  if (Store.data.ui.flashShuffle) cards = shuffle(cards);
  let i = 0, flipped = false;
  let sortMode = !!Store.data.ui.flashSort;
  let known = [], unknown = [];
  const mixDir = new Map();
  const render = () => {
    if (i >= cards.length) return sortMode ? sortDone() : (i = 0, render());
    const c = cards[i]; if (!mixDir.has(c.id)) mixDir.set(c.id, Math.random() < .5 ? 'a' : 'b'); const q = qa(set, c, set.dir === 'mix' ? mixDir.get(c.id) : null);
    app.innerHTML = modeHead(set, 'Karteikarten', `${dirSelect(set)}${starFilter(set, key)}`) + `
      ${sortMode ? `<div class="progress"><span style="color:var(--bad)">${unknown.length} noch lernen</span><div class="bar"><i class="p" style="width:${i / cards.length * 100}%"></i></div><span style="color:var(--ok)">${known.length} gewusst</span></div>` : ''}
      <div class="flash-wrap"><div class="flash ${flipped ? 'flipped' : ''}" data-card>
        <div class="face front"><span class="side">${esc(q.pside)}</span><div class="corner">${sayBtn(q.prompt, q.pl)}<button class="icon-btn ${c.star ? 'on' : ''}" data-star>${c.star ? '★' : '☆'}</button></div>${esc(q.prompt)}</div>
        <div class="face back"><span class="side">${esc(q.aside)}</span><div class="corner">${sayBtn(q.answer, q.al)}<button class="icon-btn ${c.star ? 'on' : ''}" data-star>${c.star ? '★' : '☆'}</button></div>${esc(q.answer)}</div>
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
    q.c = c; render.q = q;
  };
  const flip = () => {
    flipped = !flipped; $('[data-card]', app)?.classList.toggle('flipped', flipped);
    const q = render.q; if (S().autoSpeak) TTS.speak(flipped ? q.answer : q.prompt, flipped ? q.al : q.pl);
  };
  const go = d => { i = (i + d + cards.length) % cards.length; flipped = false; render(); };
  const sort = ok => { (ok ? known : unknown).push(cards[i]); logAnswer(); Store.save(); i++; flipped = false; render(); };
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
    if (star) { const c = cards[i]; c.star = !c.star; Store.save(); $$('[data-star]', app).forEach(s => { s.classList.toggle('on', c.star); s.textContent = c.star ? '★' : '☆'; }); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'prev') go(-1);
    if (act === 'next') go(1);
    if (act === 'yes') sort(true);
    if (act === 'no') sort(false);
    if (act === 'again-unknown') { cards = shuffle(unknown); known = []; unknown = []; i = 0; render(); }
    if (act === 'restart') { cards = Store.data.ui.flashShuffle ? shuffle(poolOf(set, key)) : poolOf(set, key); known = []; unknown = []; i = 0; render(); }
  };
  app.onchange = e => {
    const o = e.target.dataset.opt; if (!o) return;
    if (o === 'autoSpeak') { S().autoSpeak = e.target.checked; Store.save(); return; }
    Store.data.ui[o] = e.target.checked; Store.save();
    if (o === 'flashSort') { sortMode = e.target.checked; known = []; unknown = []; i = 0; }
    if (o === 'flashShuffle') { cards = e.target.checked ? shuffle(poolOf(set, key)) : poolOf(set, key); i = 0; }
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
  const pool = () => poolOf(set, key);
  const counts = () => { const p = pool(); return { n: p.length, m: p.filter(c => c.learn >= 2).length, f: p.filter(c => c.learn === 1).length }; };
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
    const open = pool().filter(c => (c.learn || 0) < 2);
    if (!open.length) return finished();
    round++; stats = { right: 0, wrong: 0 };
    // angefangene Karten zuerst, dann neue
    const started = open.filter(c => c.learn === 1), fresh = open.filter(c => !c.learn);
    roundCards = started.concat(fresh).slice(0, S().roundSize);
    queue = shuffle(roundCards).map(card => ({ card, tries: 0 }));
    next();
  }
  function next() {
    timers.forEach(clearTimeout); timers = [];
    if (!queue.length) return roundSummary();
    ask(queue.shift());
  }
  function ask(item) {
    const c = item.card; const q = qa(set, c);
    const dis = distractors(set, c, q.d);
    const type = kind() === 'write' || dis.length < 1 ? 'write' : kind() === 'mc' ? 'mc' : (c.learn || 0) === 0 ? 'mc' : 'write';
    let answered = false;
    const finish = (ok, resHtml, extra) => {
      answered = true; logAnswer();
      if (ok) {
        stats.right++;
        c.learn = type === 'mc' && kind() === 'mixed' ? Math.max(c.learn || 0, 1) : 2;
        if (c.learn >= 2) graduate(c);
      } else {
        stats.wrong++; c.learn = 0;
        if (item.tries < 3) queue.splice(Math.min(queue.length, 2 + Math.floor(Math.random() * 2)), 0, { card: c, tries: item.tries + 1 });
      }
      Store.save();
      $('[data-fb]', app).innerHTML = resHtml;
      const prog = $('.progress', app); if (prog) prog.outerHTML = head().split('</header>')[1];
      if (ok && !extra) later(next, S().advanceMs);
      else if (extra) extra();
    };
    app.innerHTML = head() + `<div class="qcard">
      <div class="qlabel">${esc(q.pside)} ${(c.learn || 0) === 1 ? '<span class="lvl l1" title="vertraut"></span>' : ''}</div>
      <div class="prompt"><span class="txt">${esc(q.prompt)}</span>${sayBtn(q.prompt, q.pl)}</div>
      ${type === 'mc' ? `<div class="qlabel" style="margin-bottom:8px">Wähle die richtige Antwort</div><div class="options">${shuffle([q.answer, ...dis]).map((o, k) => `<button class="opt" data-o="${esc(o)}"><span class="k">${k + 1}</span><span>${esc(o)}</span></button>`).join('')}</div>`
        : `<div class="qlabel" style="margin-bottom:8px">Deine Antwort (${esc(q.aside)})</div>
           <form class="answer-row" data-form autocomplete="off"><input class="input" data-in autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done" placeholder="Antwort eintippen"><button class="btn primary">OK</button></form>
           ${charBar(q.al)}
           <div class="row" style="margin-top:8px"><button class="btn ghost small" data-act="dunno">Weiß ich nicht</button></div>`}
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
        finish(ok, feedbackHtml({ ok, kind: 'mc' }, q.answer), ok ? null : cont);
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
        const res = grade(given, q.answer);
        input.disabled = true; $('[data-form] button', app).disabled = true; $('[data-act=dunno]', app)?.remove();
        if (res.ok && S().autoSpeak) TTS.speak(q.answer, q.al);
        if (res.ok) return finish(true, feedbackHtml(res, q.answer));
        finish(false, feedbackHtml(res, q.answer, given) + (res.kind === 'wrong' ? override() : ''), () => {
          if (S().retype) {
            $('[data-fb]', app).insertAdjacentHTML('beforeend', `<div style="margin-top:12px"><div class="qlabel" style="margin-bottom:6px">Zum Einprägen abtippen:</div><form class="answer-row" data-retype autocomplete="off"><input class="input" data-in2 autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${esc(q.answer)}"><button class="btn primary">OK</button></form></div>`);
            const r = $('[data-in2]', app); r.focus();
            $('[data-retype]', app).onsubmit = ev => { ev.preventDefault(); if (grade(r.value, q.answer).ok) next(); else { r.classList.add('shake'); toast('Noch nicht ganz – schau genau hin'); } };
          } else cont();
        });
      };
      $('[data-form]', app).onsubmit = e => { e.preventDefault(); submit(input.value); };
      app.onclick = e => {
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (act === 'dunno') submit('');
        if (act === 'next') next();
        if (act === 'override') {
          // Fehler zurücknehmen: als richtig werten
          stats.wrong--; stats.right++;
          const idx = queue.findIndex(x => x.card === c); if (idx >= 0) queue.splice(idx, 1);
          c.learn = 2; graduate(c); Store.save(); next();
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
      <ul class="term-list">${roundCards.map(c => `<li><div class="t"><span class="lvl ${c.learn >= 2 ? 'l2' : c.learn === 1 ? 'l1' : ''}"></span>${esc(c.a)}</div><div class="d">${esc(c.b)}</div><div></div></li>`).join('')}</ul>
      <div class="row" style="justify-content:flex-end"><button class="btn primary" data-act="go">Weiter <kbd>Enter</kbd></button></div>
    </div>`;
    bindHead();
    app.onclick = e => { if (e.target.closest('[data-act=go]')) startRound(); };
    keyHandler = e => { if (e.key === 'Enter' && !typing(e)) { e.preventDefault(); startRound(); } };
  }
  function finished() {
    const n = pool().length;
    app.innerHTML = head() + `<div class="qcard center stack">
      <div class="celebrate">🏆</div><h2 style="margin:0">Alle ${n} Begriffe gemeistert!</h2>
      <p class="muted">Die Karten sind jetzt in der Langzeitwiederholung und kommen wieder, kurz bevor du sie vergessen würdest.</p>
      <div class="row" style="justify-content:center">
        <a class="btn primary" href="#/test/${esc(set.id)}">Test machen</a>
        <a class="btn" href="#/match/${esc(set.id)}">Zuordnen spielen</a>
        <button class="btn" data-act="reset">Lernen neu starten</button>
      </div></div>`;
    bindHead();
    app.onclick = e => { if (e.target.closest('[data-act=reset]')) { pool().forEach(c => c.learn = 0); Store.save(); round = 0; startRound(); } };
  }
  if (!pool().length) { app.innerHTML = modeHead(set, 'Lernen', tools()) + '<p>Keine Karten.</p>'; bindHead(); return; }
  startRound();
}

/* ---------- Langzeitwiederholung (Spaced Repetition) ---------- */
function viewReview(onlySet) {
  const sets = onlySet ? [onlySet] : Store.data.sets;
  const { due, fresh } = dueCards(sets);
  let queue = shuffle(due).concat(fresh.slice(0, newLeft()));
  const total = queue.length; let done = 0, shown = false, cur = null;
  const back = onlySet ? `#/set/${onlySet.id}` : '#/';
  const head = () => `<header class="mode-head"><a class="back" href="${back}">←</a><h1>Langzeit-Wiederholung${onlySet ? ` · ${esc(onlySet.title)}` : ''}</h1></header>
    <div class="progress"><span>${done} erledigt</span><div class="bar"><i class="p" style="width:${total ? done / total * 100 : 0}%"></i></div><span>${queue.length} übrig</span></div>`;
  const render = () => {
    if (!queue.length) return empty();
    cur = queue[0]; shown = false;
    const { set, card } = cur; const q = qa(set, card);
    const isNew = !card.srs;
    app.innerHTML = head() + `<div class="qcard">
      <div class="qlabel">${esc(set.title)} · ${esc(q.pside)} ${isNew ? '<span class="badge" style="background:var(--primary)">neu</span>' : ''}</div>
      <div class="prompt"><span class="txt">${esc(q.prompt)}</span>${sayBtn(q.prompt, q.pl)}</div>
      <form class="answer-row" data-form autocomplete="off"><input class="input" data-in autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Antwort tippen (optional) – Enter zeigt Lösung"><button class="btn primary">Zeigen</button></form>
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
    const { card } = cur;
    const res = given.trim() ? grade(given, q.answer) : null;
    const opts = [1, 2, 3, 4].map(g => schedule(card, g));
    $('[data-form]', app).remove();
    $('[data-reveal]', app).innerHTML = `<hr class="reveal-line">
      <div class="qlabel">${esc(q.aside)}</div>
      <div class="prompt"><span class="txt">${esc(q.answer)}</span>${sayBtn(q.answer, q.al)}</div>
      ${res ? `<div class="feedback ${res.ok ? (res.kind === 'exact' ? 'ok' : 'warn') : 'bad'}">${res.ok ? '✓ ' + (gradeNote[res.kind] || 'Richtig getippt') : `✗ Du hast „${esc(given)}“ geschrieben`}</div>` : ''}
      <div class="grades">
        ${['Nochmal', 'Schwer', 'Gut', 'Leicht'].map((l, k) => `<button class="btn g${k + 1}" data-g="${k + 1}">${l}<small>${fmtIvl(opts[k])}</small></button>`).join('')}
      </div>`;
    if (S().autoSpeak) TTS.speak(q.answer, q.al);
    const sugg = res ? (res.ok ? (res.kind === 'exact' ? 3 : 2) : 1) : 3;
    $(`[data-g="${sugg}"]`, app).focus();
  };
  const rate = g => {
    const { card } = cur;
    if (!card.srs) { const k = today(); Store.data.stats.newIntro[k] = (Store.data.stats.newIntro[k] || 0) + 1; }
    card.srs = schedule(card, g);
    if (g >= 3 && card.learn < 2) card.learn = Math.max(card.learn || 0, 1);
    logAnswer(); Store.save();
    queue.shift();
    if (g === 1) queue.splice(Math.min(queue.length, 3), 0, cur); else done++;
    render();
  };
  const empty = () => {
    const { due: d2, fresh: f2 } = dueCards(sets);
    const nextDue = sets.flatMap(s => s.cards).filter(c => c.srs).map(c => c.srs.due).sort((a, b) => a - b)[0];
    app.innerHTML = head() + `<div class="qcard center stack">
      <div class="celebrate">${done ? '🎉' : '😌'}</div>
      <h2 style="margin:0">${done ? `${plural(done, 'Karte', 'Karten')} wiederholt – fertig für heute!` : 'Nichts fällig'}</h2>
      <p class="muted">${nextDue ? `Nächste Wiederholung: ${new Date(nextDue).toLocaleString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}` : 'Noch keine Karten in der Wiederholung.'}
      ${f2.length && !newLeft() ? `<br>Tageslimit für neue Karten erreicht (${S().newPerDay}). Änderbar in den Einstellungen.` : ''}</p>
      <div class="row" style="justify-content:center">
        ${f2.length && !newLeft() ? `<button class="btn" data-act="more">+10 neue Karten heute</button>` : ''}
        <a class="btn primary" href="${back}">Zurück</a></div></div>`;
    app.onclick = e => { if (e.target.closest('[data-act=more]')) { Store.data.stats.newIntro[today()] = Math.max(0, (Store.data.stats.newIntro[today()] || 0) - 10); Store.save(); route(); } };
    void d2;
  };
  app.onclick = e => { const g = e.target.closest('[data-g]'); if (g) rate(+g.dataset.g); };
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
  const cfg = { count: Math.min(ui.testCount || 20, poolOf(set, key).length), types: ui.testTypes || ['write', 'mc', 'tf', 'match'] };
  const setup = () => {
    const n = poolOf(set, key).length;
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
    const cards = shuffle(poolOf(set, key)).slice(0, cfg.count);
    const qs = []; const matchCards = [];
    cards.forEach((c, k) => {
      let t = cfg.types[k % cfg.types.length];
      const q = qa(set, c);
      const dis = distractors(set, c, q.d);
      if ((t === 'mc' || t === 'tf') && !dis.length) t = 'write';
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
        const head = `<div class="test-q" data-q="${qi}"><div class="qn">Frage ${num} · ${{ write: 'Schreiben', mc: 'Multiple Choice', tf: 'Wahr oder falsch' }[x.t]}</div><div class="qp">${esc(x.q.prompt)}</div>`;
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
      qs.forEach((x, qi) => {
        const box = $(`[data-q="${qi}"]`, app); const sol = $('[data-sol]', box);
        if (x.t === 'match') {
          x.items.forEach((it, k) => {
            all++; const sel = $(`[data-m="${qi}-${k}"]`, box); const ok = sel.value !== '' && x.letters[+sel.value] === k;
            if (ok) right++; else wrongCards.push(it.c);
            sel.closest('.mrow').classList.add(ok ? 'ok' : 'bad');
            if (!ok) sel.closest('.mrow').insertAdjacentHTML('beforeend', `<span class="small" style="color:var(--ok)">→ ${L[x.letters.indexOf(k)]}</span>`);
          });
          return;
        }
        all++; let ok = false, given = '';
        if (x.t === 'write') { given = $(`[data-w="${qi}"]`, box).value; const r = grade(given, x.q.answer); ok = r.ok; }
        if (x.t === 'mc') { const v = $(`[name=mc${qi}]:checked`, box); ok = !!v && x.opts[+v.value] === x.q.answer; $$('.opt', box).forEach((l, k) => { if (x.opts[k] === x.q.answer) l.classList.add('correct'); else if (v && +v.value === k) l.classList.add('wrong'); }); }
        if (x.t === 'tf') { const v = $(`[name=tf${qi}]:checked`, box); ok = !!v && (v.value === '1') === x.truth; }
        if (ok) right++; else wrongCards.push(x.c);
        box.classList.add(ok ? 'res-ok' : 'res-bad');
        sol.innerHTML = ok ? '<span style="color:var(--ok)">✓ Richtig</span>' : `<span style="color:var(--bad)">✗</span> Richtig: <b>${esc(x.q.answer)}</b>`;
      });
      $$('input, select', app).forEach(i => i.disabled = true);
      const pct = Math.round(right / all * 100);
      for (let k = 0; k < all; k++) logAnswer();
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
        if (a === 'learnwrong') { wrongCards.forEach(c => c.learn = 0); Store.save(); location.hash = `#/learn/${esc(set.id)}`; }
      };
    };
  };
  if (!poolOf(set, key).length) { app.innerHTML = modeHead(set, 'Test') + '<p>Keine Karten.</p>'; return; }
  setup();
}

/* ---------- Zuordnen (Zeitspiel) ---------- */
function viewMatch(set) {
  const key = 'match';
  const best = () => Store.data.stats.best['match:' + set.id];
  const start = () => {
    const pool = poolOf(set, key);
    const n = Math.min(6, pool.length);
    if (n < 2) { app.innerHTML = modeHead(set, 'Zuordnen') + '<p>Du brauchst mindestens 2 Karten.</p>'; return; }
    const cards = shuffle(pool).slice(0, n);
    const tiles = shuffle(cards.flatMap(c => [{ id: c.id, t: c.a, side: 'a' }, { id: c.id, t: c.b, side: 'b' }]));
    let t0 = null, penalty = 0, sel = null, left = n, raf = null, lock = false;
    app.innerHTML = modeHead(set, 'Zuordnen', `${starFilter(set, key)}<span class="timer" data-timer>0,0</span>`) + `
      <p class="muted small">Tippe zusammengehörige Paare an. Falsche Paare kosten 1 Sekunde.${best() ? ` Bestzeit: <b>${(best() / 1000).toFixed(1).replace('.', ',')} s</b>` : ''}</p>
      <div class="match-grid">${tiles.map((x, k) => `<button class="tile" data-k="${k}">${esc(x.t)}</button>`).join('')}</div>`;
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
          if (rec) Store.data.stats.best['match:' + set.id] = ms;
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
  const best = () => Store.data.stats.best['blitz:' + set.id] || 0;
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
    const pool = poolOf(set, key);
    if (pool.length < 2) { toast('Mindestens 2 Karten nötig'); return; }
    let end = performance.now() + 60e3, score = 0, combo = 0, right = 0, wrong = 0, q = null, raf, bag = [];
    const missed = new Map();
    const nextQ = () => {
      if (!bag.length) bag = shuffle(pool);
      const c = bag.pop(); const x = qa(set, c); const truth = Math.random() < .5;
      const d = distractors(set, c, x.d, 1)[0];
      q = { c, x, truth: truth || !d, shown: truth || !d ? x.answer : d };
      $('[data-pair]', app).innerHTML = `<div class="a">${esc(x.prompt)}</div><div class="eq">=</div><div class="b">${esc(q.shown)}</div>`;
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
      logAnswer();
      $('[data-score]', app).textContent = `${score} Punkte`; $('[data-combo]', app).textContent = combo >= 5 ? `🔥 ×${1 + Math.floor(combo / 5)}` : '';
      nextQ();
    };
    const over = () => {
      cancelAnimationFrame(raf); keyHandler = null;
      const rec = score > best(); if (rec) Store.data.stats.best['blitz:' + set.id] = score; Store.save();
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
  let cards = shuffle(poolOf(set, key)); let i = 0, right = 0; const wrong = [];
  const render = () => {
    if (i >= cards.length) return done();
    const c = cards[i]; const q = qa(set, c, set.dir === 'mix' ? 'a' : null);
    if (!q.al || q.al === 'la') {
      app.innerHTML = head() + `<p class="panel">Für die Antwortseite („${esc(q.aside)}“) ist keine Sprache mit Stimme eingestellt. <a href="#/edit/${esc(set.id)}">Sprache im Set festlegen</a> oder oben die Richtung wechseln.</p>`;
      bindDir(set); bindStar(set, key); return;
    }
    let answered = false;
    app.innerHTML = head() + `<div class="progress"><span>${i + 1}/${cards.length}</span><div class="bar"><i class="p" style="width:${i / cards.length * 100}%"></i></div><span>${right} ✓</span></div>
      <div class="qcard">
        <div class="center"><button class="btn primary" data-act="play" style="min-height:64px;font-size:1.2rem">🔊 Anhören <kbd>Esc</kbd></button>
        <button class="btn" data-act="slow">🐢 Langsam</button></div>
        <p class="hint center">Bedeutung: <b>${esc(q.prompt)}</b></p>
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
      answered = true; const res = grade(input.value, q.answer); input.disabled = true; logAnswer();
      if (res.ok) right++; else wrong.push(c);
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
      if (a === 'all') { cards = shuffle(poolOf(set, key)); wrong.length = 0; i = 0; right = 0; render(); }
    };
  };
  if (!cards.length) { app.innerHTML = head() + '<p>Keine Karten.</p>'; return; }
  render();
}

/* ---------- Einstellungen & Backup ---------- */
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
    const t = e.target; s[k] = t.type === 'checkbox' ? t.checked : +t.value;
    if (k === 'advanceMs') $('[data-adv]', app).textContent = t.value + ' ms';
    if (k === 'ttsRate') $('[data-rate]', app).textContent = t.value;
    Store.save();
  };
  app.onchange = e => {
    if (e.target.dataset.s && e.target.type === 'checkbox') app.oninput(e);
    if (e.target.matches('[data-file]')) {
      const f = e.target.files[0]; if (!f) return;
      f.text().then(txt => {
        const d = JSON.parse(txt);
        if (!Array.isArray(d.sets)) throw new Error('kein Vokabelblitz-Backup');
        let added = 0, replaced = 0;
        for (const raw of d.sets) {
          if (!raw || !Array.isArray(raw.cards)) continue;
          const set = cleanSet(raw);
          const idx = Store.data.sets.findIndex(s => s.id === set.id);
          if (idx >= 0) { Store.data.sets[idx] = set; replaced++; } else { Store.data.sets.push(set); added++; }
        }
        if (d.stats) for (const k of ['days', 'newIntro', 'best']) Store.data.stats[k] = { ...cleanCounts(d.stats[k]), ...Store.data.stats[k] };
        Store.save(); toast(`${added} Sets hinzugefügt, ${replaced} aktualisiert`);
      }).catch(err => toast('Import fehlgeschlagen: ' + err.message, 4000));
      e.target.value = '';
    }
  };
  app.onclick = e => {
    const a = e.target.closest('[data-act]')?.dataset.act;
    if (a === 'backup') download(`vokabelblitz-backup-${today()}.json`, JSON.stringify(Store.data, null, 1), 'application/json');
    if (a === 'wipe' && confirm('Wirklich ALLE Sets und Fortschritte löschen? Das lässt sich nicht rückgängig machen.') && confirm('Ganz sicher? Ohne Backup sind die Daten weg.')) {
      localStorage.removeItem(Store.key); Store.load(); Store.data.sets = []; Store.save(); location.hash = '#/';
    }
  };
}

/* ---------- Start ---------- */
Store.load();
TTS.init();
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
updateBadge();
setInterval(updateBadge, 60e3);
route();
