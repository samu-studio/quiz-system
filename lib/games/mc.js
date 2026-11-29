'use strict';
/*
 * Multiple-Choice-Spiel: Master schaltet Frage fuer Frage frei, Spieler waehlen
 * eine Antwort, Master loest auf (Punkte fuer richtige Antworten).
 */
const { config } = require('../config');
const { game, recordScore } = require('../state');
const { shuffle, normQuestion } = require('../util');
const bus = require('../bus');

function activeMcCfg() {
  const g = config.games.mc || {};
  const prof = (g.profiles && g.profiles[g.activeProfile]) || {};
  const intro = typeof prof.intro === 'string' ? prof.intro : '';
  const questions = Array.isArray(prof.questions)
    ? prof.questions.map(normQuestion).filter(Boolean) : [];
  const points = Number.isFinite(prof.points) ? prof.points : 100;
  return {
    intro,
    questions,
    points,
    shuffleQuestions: !!prof.shuffleQuestions,
    shuffleAnswers: !!prof.shuffleAnswers,
    // Fehlt der Schalter (alte Profile), bleibt die Antwort wie frueher fix.
    antwortAendern: !!prof.antwortAendern,
    mehrfachAuswahl: !!prof.mehrfachAuswahl,
    mehrfachWertung: prof.mehrfachWertung === 'teilweise' ? 'teilweise' : 'exakt'
  };
}

// Auswahl eines Spielers als Array von Anzeigeindizes (sortiert). Alte
// Rundenzustaende (state.json) speicherten einen einzelnen Index.
function mcSel(v) {
  if (Array.isArray(v)) return v;
  if (Number.isInteger(v)) return [v];
  return [];
}

// Punkte fuer eine Auswahl gegen die richtigen Anzeigeindizes.
// Einfachauswahl: eine der richtigen Antworten getroffen -> volle Punkte.
// Mehrfachauswahl 'exakt': genau die richtigen gewaehlt -> volle Punkte.
// Mehrfachauswahl 'teilweise': (Treffer - Fehlgriffe) / Anzahl richtige, min. 0.
function mcPointsFor(cfg, sel, correctDisplay) {
  if (!sel.length || !correctDisplay.length) return 0;
  if (!cfg.mehrfachAuswahl) return correctDisplay.includes(sel[0]) ? cfg.points : 0;
  const hits = sel.filter((o) => correctDisplay.includes(o)).length;
  const wrongs = sel.length - hits;
  if (cfg.mehrfachWertung === 'teilweise') {
    return Math.round(cfg.points * Math.max(0, hits - wrongs) / correctDisplay.length);
  }
  return (wrongs === 0 && hits === correctDisplay.length) ? cfg.points : 0;
}

// Aufgeloeste Konfiguration des aktiven Zeitdruck-Profils (inkl. Loesungen, darum

// Laufzeitzustand auf den Lobby-Zustand zuruecksetzen (nichts gestartet).
// Punkte (game.scores) bleiben bewusst erhalten – dafuer gibt es resetScores.
function initMc() {
  game.mc = { qOrder: [], pos: -1, phase: 'lobby', answers: {}, answerPerm: [], groupPick: null };
}

// Aktuelle Frage vorbereiten: Antwort-Anzeigereihenfolge festlegen (optional
// gemischt) und gesammelte Antworten der Vorfrage leeren.
function loadMcQuestion() {
  const cfg = activeMcCfg();
  const qi = game.mc.qOrder[game.mc.pos];
  const q = cfg.questions[qi];
  game.mc.groupPick = null;
  if (!q) { game.mc.answerPerm = []; game.mc.answers = {}; return; }
  let perm = q.answers.map((_, i) => i);
  if (cfg.shuffleAnswers) perm = shuffle(perm);
  game.mc.answerPerm = perm;   // Anzeigeindex -> Originalindex
  game.mc.answers = {};        // clientId -> gewaehlte Anzeigeindizes (Array)
}

// Nicht an einen Teilnehmer gebundene "Allgemeinheit einigt sich auf ..."-Wahl:
// der Master klickt live eine Antwort an (aenderbar bis zur Aufloesung), fuer
// den Nur-Master-Modus ohne Punktevergabe – reine Spannungs-/Anzeigefunktion.
function mcSetGroupPick(idx) {
  if (game.mc.phase !== 'question') return;
  const i = Number(idx);
  if (!Number.isInteger(i) || i < 0 || i >= game.mc.answerPerm.length) return;
  game.mc.groupPick = i;
  bus.broadcast();
}

// Oeffentliche (maskierte) MC-Sicht fuer Spieler/Bildschirm. In der Fragephase
// wird die richtige Antwort NICHT verraten; erst in der Aufloesung kommen
// correct-Index + Stimmverteilung dazu.
function publicMc() {
  const cfg = activeMcCfg();
  const mc = game.mc;
  const out = {
    phase: mc.phase,
    intro: cfg.intro,
    // In der Lobby ist qOrder noch leer -> Fragenanzahl aus der Konfig zeigen.
    total: mc.qOrder.length || cfg.questions.length,
    number: mc.pos + 1,               // 1-basierte aktuelle Fragennummer
    answeredCount: Object.keys(mc.answers).length,
    points: cfg.points,
    aendern: cfg.antwortAendern,
    mehrfach: cfg.mehrfachAuswahl
  };
  if (mc.phase === 'question' || mc.phase === 'reveal') {
    const q = cfg.questions[mc.qOrder[mc.pos]];
    if (q) {
      out.question = q.q;
      out.answers = mc.answerPerm.map((oi) => q.answers[oi]);  // in Anzeigereihenfolge
      if (mc.phase === 'question') out.groupPick = mc.groupPick;
      if (mc.phase === 'reveal') {
        out.correct = mc.answerPerm.indexOf(q.correct);         // (erster) richtiger Anzeigeindex
        out.corrects = mc.answerPerm.map((oi, di) => (q.corrects.includes(oi) ? di : -1)).filter((di) => di >= 0);
        const dist = mc.answerPerm.map(() => 0);
        for (const v of Object.values(mc.answers)) {
          for (const opt of mcSel(v)) if (opt >= 0 && opt < dist.length) dist[opt]++;
        }
        out.dist = dist;                                        // Stimmen je Anzeigeindex
      }
    }
  }
  return out;
}


function mcStart() {
  const cfg = activeMcCfg();
  if (cfg.questions.length === 0) return;
  let order = cfg.questions.map((_, i) => i);
  if (cfg.shuffleQuestions) order = shuffle(order);
  game.mc.qOrder = order;
  game.mc.pos = 0;
  game.mc.phase = 'question';
  loadMcQuestion();
  bus.broadcast();
}

// Aktuelle Frage aufloesen: richtige Antwort zeigen und allen Spielern mit
// korrekter Wahl die Punkte gutschreiben (einmalig pro Frage).
function mcReveal() {
  if (game.mc.phase !== 'question') return;
  const cfg = activeMcCfg();
  const q = cfg.questions[game.mc.qOrder[game.mc.pos]];
  if (q) {
    const correctDisplay = game.mc.answerPerm.map((oi, di) => (q.corrects.includes(oi) ? di : -1)).filter((di) => di >= 0);
    for (const [id, v] of Object.entries(game.mc.answers)) {
      const pts = mcPointsFor(cfg, mcSel(v), correctDisplay);
      if (pts > 0) recordScore(id, pts, { game: 'mc' });
    }
  }
  game.mc.phase = 'reveal';
  bus.broadcast();
}

// Weiter: zur naechsten Frage springen; nach der letzten -> Endstand (done).
// Aus der Fragephase heraus zaehlt das als Ueberspringen (ohne Punkte).
function mcNext() {
  if (game.mc.phase !== 'question' && game.mc.phase !== 'reveal') return;
  if (game.mc.pos + 1 >= game.mc.qOrder.length) {
    game.mc.phase = 'done';
    bus.broadcast();
    return;
  }
  game.mc.pos++;
  game.mc.phase = 'question';
  loadMcQuestion();
  bus.broadcast();
}


// Spieler-Antwort uebernehmen (msg.option = ein Index, msg.options = Liste).
// Ohne antwortAendern zaehlt die erste Abgabe; mit Mehrfachauswahl darf die
// Liste mehrere Indizes enthalten, sonst nur einen. Leere Liste (nur wenn
// aenderbar) zieht die Antwort zurueck.
function mcApplyAnswer(id, msg) {
  if (game.mc.phase !== 'question') return;
  const cfg = activeMcCfg();
  const had = game.mc.answers[id] != null;
  if (had && !cfg.antwortAendern) return;
  const n = game.mc.answerPerm.length;
  let raw = Array.isArray(msg.options) ? msg.options : [msg.option];
  let sel = Array.from(new Set(raw.map(Number).filter((o) => Number.isInteger(o) && o >= 0 && o < n)))
    .sort((a, b) => a - b);
  if (!cfg.mehrfachAuswahl) sel = sel.slice(0, 1);
  if (!sel.length) {
    if (!had || !Array.isArray(msg.options)) return;
    delete game.mc.answers[id];
  } else {
    game.mc.answers[id] = sel;
  }
  bus.broadcast();
}

// Master gibt einen Spieler wieder frei: seine Antwort wird verworfen, er darf
// neu antworten ('all' = alle). Nur waehrend der Fragephase.
function mcRelease(clientId) {
  if (game.mc.phase !== 'question') return;
  if (clientId === 'all') game.mc.answers = {};
  else delete game.mc.answers[clientId];
  bus.broadcast();
}

module.exports = { activeMcCfg, mcRelease, mcSel, mcApplyAnswer, initMc, loadMcQuestion, publicMc, mcStart, mcReveal, mcNext, mcSetGroupPick };
