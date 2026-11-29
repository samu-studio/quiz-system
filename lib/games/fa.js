'use strict';
/*
 * Freie Antwort (fa): eine Frage wird angezeigt, jeder Spieler schickt GENAU eine
 * Freitext-Antwort (danach gesperrt, der Master kann einzelne wieder freigeben).
 * Der Master bewertet jede Antwort richtig/falsch (optional automatisch, wenn sie
 * einer hinterlegten Lösung entspricht). „Alle Antworten anzeigen" deckt Lösung +
 * alle Antworten mit Bewertung auf dem Bildschirm auf und vergibt die Punkte.
 */
const { config } = require('../config');
const { game, participants, publicPlayer, recordScore } = require('../state');
const { shuffle } = require('../util');
const bus = require('../bus');

// Eine Frage normalisieren: { frage, loesung } – Lösung optional, mehrere richtige
// Varianten mit „|" getrennt (z. B. „Rom | Roma").
function normFaQuestion(it) {
  if (!it || typeof it !== 'object') return null;
  const frage = typeof it.frage === 'string' ? it.frage.trim().slice(0, 300) : '';
  const loesung = typeof it.loesung === 'string' ? it.loesung.trim().slice(0, 200) : '';
  if (!frage) return null;
  return { frage, loesung };
}

// Vergleichsform fuer die Auto-Bewertung: Gross/Klein + Mehrfach-Leerzeichen egal.
function normFaText(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Lösungsvarianten einer Frage (aus „a | b | c").
function faVariants(loesung) {
  return String(loesung || '').split('|').map((v) => v.trim()).filter(Boolean);
}

function activeFaCfg() {
  const g = config.games.fa || {};
  const prof = (g.profiles && g.profiles[g.activeProfile]) || {};
  const intro = typeof prof.intro === 'string' ? prof.intro : '';
  const punkte = Number.isFinite(prof.punkte) ? prof.punkte : 100;
  const fragen = Array.isArray(prof.fragen) ? prof.fragen.map(normFaQuestion).filter(Boolean) : [];
  return { intro, punkte, autoBewertung: !!prof.autoBewertung, mischen: !!prof.mischen, fragen };
}

// Zustand auf die Startlobby zuruecksetzen (noch keine Frage sichtbar).
function initFa() {
  game.fa = {
    order: [],
    pos: -1,
    phase: 'lobby',
    answers: {},     // clientId -> { text, verdict: true|false|null, at }
    awarded: {}      // clientId -> beim Aufdecken vergebene Punkte (fuer Umbewertung)
  };
}

// Aus der Lobby starten: Reihenfolge festlegen (optional gemischt), Frage 1 zeigen.
function faStart() {
  if (game.fa.phase !== 'lobby') return;
  const cfg = activeFaCfg();
  if (cfg.fragen.length === 0) return;
  let order = cfg.fragen.map((_, i) => i);
  if (cfg.mischen) order = shuffle(order);
  game.fa.order = order;
  game.fa.pos = 0;
  game.fa.phase = 'question';
  game.fa.answers = {};
  game.fa.awarded = {};
  bus.broadcast();
}

function faCurrentQuestion() {
  const idx = game.fa.order[game.fa.pos];
  if (idx == null) return null;
  return activeFaCfg().fragen[idx] || null;
}

// Spieler-Antwort: nur in der Fragephase, nur EINE pro Spieler (gesperrt, bis der
// Master sie freigibt). Mit Auto-Bewertung wird eine Antwort, die einer Lösungs-
// variante entspricht, gleich als richtig vorbewertet (Master kann umstellen).
function faAnswer(p, text) {
  if (game.fa.phase !== 'question') return;
  if (game.fa.answers[p.id]) return;
  const cfg = activeFaCfg();
  const q = faCurrentQuestion();
  let verdict = null;
  if (cfg.autoBewertung && q) {
    const t = normFaText(text);
    if (faVariants(q.loesung).some((v) => normFaText(v) === t)) verdict = true;
  }
  game.fa.answers[p.id] = { text, verdict, at: Date.now() };
  bus.broadcast();
}

// Master bewertet eine Antwort (true = richtig, false = falsch, null = offen).
// Nach dem Aufdecken wird die Punktvergabe entsprechend nachkorrigiert.
function faJudge(clientId, ok) {
  const ph = game.fa.phase;
  if (ph !== 'question' && ph !== 'reveal') return;
  const a = game.fa.answers[clientId];
  if (!a) return;
  a.verdict = ok === true ? true : (ok === false ? false : null);
  if (ph === 'reveal') {
    const soll = a.verdict === true ? activeFaCfg().punkte : 0;
    const ist = game.fa.awarded[clientId] || 0;
    if (soll !== ist) {
      recordScore(clientId, soll - ist, { game: 'fa' });
      game.fa.awarded[clientId] = soll;
    }
  }
  bus.broadcast();
}

// Master gibt einen Spieler wieder frei: seine Antwort wird verworfen, er darf neu
// antworten. 'all' gibt alle frei. Nur waehrend der Fragephase.
function faRelease(clientId) {
  if (game.fa.phase !== 'question') return;
  if (clientId === 'all') game.fa.answers = {};
  else delete game.fa.answers[clientId];
  bus.broadcast();
}

// Alle Antworten + Lösung aufdecken und Punkte fuer richtige vergeben.
function faReveal() {
  if (game.fa.phase !== 'question') return;
  const pts = activeFaCfg().punkte;
  game.fa.awarded = {};
  for (const [id, a] of Object.entries(game.fa.answers)) {
    if (a.verdict === true) {
      recordScore(id, pts, { game: 'fa' });
      game.fa.awarded[id] = pts;
    }
  }
  game.fa.phase = 'reveal';
  bus.broadcast();
}

// Nächste Frage (oder Ende nach der letzten). Nur aus der Aufdeck-Phase.
function faNext() {
  if (game.fa.phase !== 'reveal') return;
  if (game.fa.pos + 1 >= game.fa.order.length) {
    game.fa.phase = 'done';
  } else {
    game.fa.pos++;
    game.fa.phase = 'question';
  }
  game.fa.answers = {};
  game.fa.awarded = {};
  bus.broadcast();
}

// Anzahl verbundener Spieler (fuer den Zaehler „x / y Antworten").
function faPlayerCount() {
  let n = 0;
  for (const p of participants.values()) if (p.role === 'player' && p.online) n++;
  return n;
}

// Oeffentliche Sicht: Frage + Zaehler. Lösung und Antworten (mit Namen und
// Bewertung) erst in der Aufdeck-Phase.
function publicFa() {
  const cfg = activeFaCfg();
  const fa = game.fa;
  const out = {
    phase: fa.phase,
    intro: cfg.intro,
    punkte: cfg.punkte,
    total: fa.order.length || cfg.fragen.length,   // in der Lobby aus der Konfig
    number: fa.pos + 1,
    answered: Object.keys(fa.answers).length,
    playerCount: faPlayerCount()
  };
  if (fa.phase === 'question' || fa.phase === 'reveal') {
    const q = faCurrentQuestion();
    out.frage = q ? q.frage : '';
    if (fa.phase === 'reveal') {
      out.loesung = q ? faVariants(q.loesung).join(' / ') : '';
      out.antworten = Object.entries(fa.answers)
        .sort((x, y) => x[1].at - y[1].at)
        .map(([id, a]) => Object.assign(publicPlayer(id), { text: a.text, verdict: a.verdict }));
    }
  }
  return out;
}

module.exports = {
  normFaQuestion, activeFaCfg, initFa, faStart, faCurrentQuestion, faAnswer, faJudge, faRelease,
  faReveal, faNext, publicFa
};
