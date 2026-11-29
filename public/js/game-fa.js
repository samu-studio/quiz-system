'use strict';
// Spiel: Freie Antwort – Bildschirm/Spieler/Master-Module.

// ===========================================================================
// SPIEL: Freie Antwort (fa) – Frage, jeder schickt eine Antwort, Master bewertet
// ===========================================================================
// Bewertungs-Symbol (✓ richtig, ✗ falsch, ? noch offen).
function faVerdictIcon(v) {
  return v === true ? '✓' : (v === false ? '✗' : '?');
}
function faVerdictClass(v) {
  return v === true ? 'ok' : (v === false ? 'bad' : 'open');
}

// --- Bildschirm: Frage + Zaehler, beim Aufdecken Lösung + alle Antworten -----
function createFaScreen(root, ctx) {
  root.innerHTML =
    '<div class="fa-screen">' +
      '<div class="mc-topline"><span class="mc-intro" data-el="intro"></span>' +
        '<span class="mc-counter" data-el="counter"></span></div>' +
      '<div class="fa-solution hidden" data-el="solution"></div>' +
      '<div class="fa-question" data-el="question"></div>' +
      '<div class="fa-count" data-el="count"></div>' +
      '<div class="fa-answers hidden" data-el="answers"></div>' +
      '<div class="mc-final hidden" data-el="final">' +
        '<div class="mc-final-title">🏁 Runde beendet</div>' +
      '</div>' +
    '</div>';
  const introEl = root.querySelector('[data-el="intro"]');
  const counterEl = root.querySelector('[data-el="counter"]');
  const solutionEl = root.querySelector('[data-el="solution"]');
  const questionEl = root.querySelector('[data-el="question"]');
  const countEl = root.querySelector('[data-el="count"]');
  const answersEl = root.querySelector('[data-el="answers"]');
  const finalEl = root.querySelector('[data-el="final"]');
  let lastSig = '';

  function update(s) {
    const fa = s.game.fa;
    if (!fa) return;
    introEl.textContent = fa.intro || '';
    const reveal = fa.phase === 'reveal';

    if (fa.phase === 'done' || fa.phase === 'lobby') {
      counterEl.textContent = fa.total ? (fa.total + ' Fragen') : '';
      questionEl.classList.toggle('hidden', fa.phase === 'done');
      questionEl.classList.remove('small');
      questionEl.innerHTML = fa.phase !== 'lobby' ? ''
        : (fa.total ? '<span class="mc-ready">✍️ Gleich geht’s los …</span>' : '<span class="mc-ready">Keine Fragen im Profil</span>');
      solutionEl.classList.add('hidden');
      countEl.classList.add('hidden');
      answersEl.classList.add('hidden');
      finalEl.classList.toggle('hidden', fa.phase !== 'done');
      return;
    }
    finalEl.classList.add('hidden');
    questionEl.classList.remove('hidden');
    counterEl.textContent = 'Frage ' + fa.number + ' / ' + fa.total;
    questionEl.textContent = fa.frage || '';
    questionEl.classList.toggle('small', reveal);

    // Lösung ganz oben (nur beim Aufdecken und nur, wenn eine hinterlegt ist)
    if (reveal && fa.loesung) {
      solutionEl.classList.remove('hidden');
      solutionEl.innerHTML = '<span class="dq-sol-label">Lösung</span>' +
        '<span class="fa-sol-text">' + escapeHtml(fa.loesung) + '</span>';
    } else {
      solutionEl.classList.add('hidden');
    }

    if (!reveal) {
      lastSig = '';
      countEl.classList.remove('hidden');
      countEl.textContent = fa.answered + ' / ' + Math.max(fa.playerCount, fa.answered) + ' Antworten';
      answersEl.classList.add('hidden');
      return;
    }
    countEl.classList.add('hidden');
    answersEl.classList.remove('hidden');
    const list = fa.antworten || [];
    // Nur bei echter Aenderung neu aufbauen (sonst startet die Einblend-Animation
    // bei jedem Broadcast neu).
    const sig = fa.number + '|' + JSON.stringify(list);
    if (sig === lastSig) return;
    lastSig = sig;
    if (list.length === 0) {
      answersEl.innerHTML = '<div class="dq-sol-none">Keine Antworten</div>';
      return;
    }
    answersEl.innerHTML = list.map((a) =>
      '<div class="fa-ans ' + faVerdictClass(a.verdict) + '">' +
        '<span class="fa-ans-who">' + avatarChip(a) + escapeHtml(a.name) + '</span>' +
        '<span class="fa-ans-text">' + escapeHtml(a.text) + '</span>' +
        '<span class="fa-ans-icon">' + faVerdictIcon(a.verdict) + '</span>' +
      '</div>'
    ).join('');
  }

  return { update };
}

// --- Spieler: Frage + Eingabe (eine Antwort), Ergebnis erst beim Aufdecken ----
function createFaPlayer(root, ctx) {
  root.className = 'game-mount';
  root.innerHTML =
    '<div class="dq-player fa-player">' +
      '<div class="mc-p-counter" data-el="counter"></div>' +
      '<div class="fa-p-question" data-el="question"></div>' +
      '<form class="dq-p-form hidden" data-el="form">' +
        '<input class="dq-p-input" data-el="input" type="text" maxlength="120" ' +
          'placeholder="Deine Antwort …" autocomplete="off" autocapitalize="off" autocorrect="off" />' +
        '<button class="btn btn-primary" data-el="send" type="submit">Senden</button>' +
      '</form>' +
      '<div class="fa-p-mine hidden" data-el="mine"></div>' +
      '<div class="dq-p-points solution hidden" data-el="solution"></div>' +
      '<div class="mc-p-feedback dq-p-feedback" data-el="feedback"></div>' +
    '</div>';
  const counterEl = root.querySelector('[data-el="counter"]');
  const questionEl = root.querySelector('[data-el="question"]');
  const form = root.querySelector('[data-el="form"]');
  const input = root.querySelector('[data-el="input"]');
  const sendBtn = root.querySelector('[data-el="send"]');
  const mineEl = root.querySelector('[data-el="mine"]');
  const solutionEl = root.querySelector('[data-el="solution"]');
  const fbEl = root.querySelector('[data-el="feedback"]');
  let qNum = -1;

  const onSubmit = (e) => {
    e.preventDefault();
    const s = ctx.state();
    if (!s || s.game.locked) return;
    const fa = s.game.fa;
    if (!fa || fa.phase !== 'question' || s.game.faMyAnswer) return;
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    ctx.send({ type: 'guess', text });
    input.value = '';
  };
  form.addEventListener('submit', onSubmit);

  function update(s) {
    const fa = s.game.fa;
    if (!fa) return;
    // Fragewechsel -> Eingabefeld leeren
    if (fa.number !== qNum) { qNum = fa.number; input.value = ''; }

    fbEl.className = 'mc-p-feedback dq-p-feedback';
    if (fa.phase === 'lobby' || fa.phase === 'done') {
      counterEl.textContent = fa.phase === 'done' ? 'Runde beendet' : '';
      questionEl.textContent = '';
      form.classList.add('hidden'); mineEl.classList.add('hidden'); solutionEl.classList.add('hidden');
      fbEl.textContent = fa.phase === 'done' ? 'Geschafft!' : 'Warte auf den Start …';
      return;
    }

    const reveal = fa.phase === 'reveal';
    const locked = !!s.game.locked;
    const mine = s.game.faMyAnswer || null;
    counterEl.textContent = 'Frage ' + fa.number + ' / ' + fa.total;
    questionEl.textContent = fa.frage || '';

    // Eingabe nur, solange noch keine Antwort abgegeben ist (sonst gesperrt)
    form.classList.toggle('hidden', reveal || !!mine);
    input.disabled = locked; sendBtn.disabled = locked;

    if (mine) {
      mineEl.classList.remove('hidden');
      mineEl.className = 'fa-p-mine' + (reveal ? ' ' + faVerdictClass(mine.verdict) : '');
      mineEl.innerHTML = '<span class="fa-p-mine-cap">Deine Antwort</span>' +
        '<span class="fa-p-mine-text">' + escapeHtml(mine.text) + '</span>' +
        (reveal ? '<span class="fa-ans-icon">' + faVerdictIcon(mine.verdict) + '</span>' : '<span class="fa-p-lock">🔒</span>');
    } else {
      mineEl.classList.add('hidden');
    }

    if (reveal && fa.loesung) {
      solutionEl.classList.remove('hidden');
      solutionEl.textContent = fa.loesung;
    } else {
      solutionEl.classList.add('hidden');
    }

    if (reveal) {
      if (!mine) fbEl.textContent = 'Keine Antwort abgegeben.';
      else if (mine.verdict === true) { fbEl.classList.add('good'); fbEl.textContent = '✓ Richtig! +' + (mine.points || 0); }
      else if (mine.verdict === false) { fbEl.classList.add('false'); fbEl.textContent = '✗ Leider falsch.'; }
      else fbEl.textContent = 'Nicht bewertet.';
    } else if (mine) {
      fbEl.textContent = 'Abgeschickt – warte auf die Auflösung …';
    } else {
      fbEl.textContent = locked ? '🔒 Gesperrt' : 'Eine Antwort – gut überlegen!';
    }
  }

  return {
    update,
    destroy() { form.removeEventListener('submit', onSubmit); }
  };
}

// --- Master: Ablauf + Frage/Lösung + Antworten bewerten/freigeben -------------
function createFaMaster(root, ctx) {
  root.innerHTML =
    '<section class="panel">' +
      '<div class="phase-indicator" data-el="phase">–</div>' +
      '<div class="control-grid">' +
        '<button class="btn btn-primary big" data-act="faStart">▶ Starten</button>' +
        '<button class="btn btn-warn big" data-act="faReveal">👁 Alle Antworten anzeigen</button>' +
        '<button class="btn btn-success big" data-act="faNext">⏭ Nächste Frage</button>' +
        '<button class="btn btn-ghost" data-act="faReleaseAll">🔓 Alle freigeben</button>' +
        '<button class="btn btn-ghost" data-act="faReset">↺ Zurücksetzen</button>' +
      '</div>' +
      '<p class="muted small" data-el="hint"></p>' +
    '</section>' +
    '<section class="panel">' +
      '<h3>Aktuelle Frage (<span data-el="prog">0/0</span>)</h3>' +
      '<div class="fa-m-question" data-el="question"></div>' +
      '<div class="dq-m-solution" data-el="solution"></div>' +
    '</section>' +
    '<section class="panel">' +
      '<h3>Antworten (<span data-el="acount">0</span>)</h3>' +
      '<div class="dq-m-body" data-el="body"></div>' +
    '</section>';

  const phaseEl = root.querySelector('[data-el="phase"]');
  const hintEl = root.querySelector('[data-el="hint"]');
  const progEl = root.querySelector('[data-el="prog"]');
  const questionEl = root.querySelector('[data-el="question"]');
  const solutionEl = root.querySelector('[data-el="solution"]');
  const acountEl = root.querySelector('[data-el="acount"]');
  const bodyEl = root.querySelector('[data-el="body"]');
  const startBtn = root.querySelector('[data-act="faStart"]');
  const revealBtn = root.querySelector('[data-act="faReveal"]');
  const nextBtn = root.querySelector('[data-act="faNext"]');
  const relAllBtn = root.querySelector('[data-act="faReleaseAll"]');
  const PHASE_LABEL = { lobby: '⚪ Bereit', question: '✍️ Spieler antworten', reveal: '👁 Aufgedeckt', done: '🏁 Beendet' };

  root.querySelectorAll('[data-act]').forEach((b) => {
    b.addEventListener('click', async () => {
      const act = b.dataset.act;
      if (act === 'faReset' && !(await confirmModal('Runde zurücksetzen (zurück in die Startlobby)? Punkte bleiben erhalten.', { title: 'Zurücksetzen', okText: 'Zurücksetzen' }))) return;
      if (act === 'faReleaseAll') {
        if (!(await confirmModal('Alle Antworten dieser Frage verwerfen? Alle Spieler dürfen neu antworten.', { title: 'Alle freigeben', okText: 'Freigeben', danger: true }))) return;
        ctx.send({ type: 'master', action: 'faRelease', clientId: 'all' });
        return;
      }
      if (act === 'faReveal') {
        const s = ctx.state();
        const answers = (s && s.game.faAnswers) || {};
        const open = Object.values(answers).filter((a) => a.verdict == null).length;
        if (open > 0 && !(await confirmModal(open + ' Antwort' + (open === 1 ? ' ist' : 'en sind') + ' noch nicht bewertet (zählen als 0 Punkte). Trotzdem aufdecken?', { title: 'Aufdecken', okText: 'Aufdecken' }))) return;
      }
      ctx.send({ type: 'master', action: act });
    });
  });

  function judgeBtn(label, cls, active, title, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn small ' + (active ? cls : 'btn-ghost');
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  }

  function update(s) {
    const fa = s.game.fa || { phase: 'lobby', total: 0 };
    const admin = ctx.admin();
    const cfg = (admin && admin.faCfg) || null;
    const phase = fa.phase;
    const answers = s.game.faAnswers || {};
    const isLast = fa.number >= fa.total;

    phaseEl.textContent = PHASE_LABEL[phase] || phase;
    progEl.textContent = (phase === 'question' || phase === 'reveal') ? (fa.number + '/' + fa.total) : (fa.total + ' Fragen');
    startBtn.disabled = phase !== 'lobby' || !fa.total;
    revealBtn.disabled = phase !== 'question';
    nextBtn.disabled = phase !== 'reveal';
    nextBtn.textContent = (phase === 'reveal' && isLast) ? '🏁 Beenden' : '⏭ Nächste Frage';
    relAllBtn.disabled = phase !== 'question' || Object.keys(answers).length === 0;

    if (phase === 'lobby' && !fa.total) {
      hintEl.textContent = 'Keine Fragen in diesem Profil. Lege sie im Tab „🎲 Spiele" → „⚙️ Konfigurieren" an.';
    } else if (phase === 'lobby') {
      hintEl.textContent = fa.total + ' Frage' + (fa.total === 1 ? '' : 'n') + ' bereit – „Starten" zeigt Frage 1.';
    } else if (phase === 'question') {
      hintEl.textContent = 'Antworten bewerten (✓/✗). Die Spieler sehen ihr Ergebnis erst beim Aufdecken.' +
        (cfg && cfg.autoBewertung ? ' Auto-Bewertung ist an: Treffer auf die Lösung sind vorbewertet.' : '') +
        (cfg ? ' Richtig = ' + cfg.punkte + ' Pkt.' : '');
    } else if (phase === 'reveal') {
      hintEl.textContent = 'Bewertung lässt sich noch ändern – Punkte werden nachkorrigiert. ' +
        (isLast ? '„Beenden" schließt die Runde ab.' : '„Nächste Frage" geht weiter.');
    } else {
      hintEl.textContent = 'Runde beendet. „Zurücksetzen" für einen neuen Durchlauf.';
    }

    if (phase === 'question' || phase === 'reveal') {
      questionEl.textContent = fa.frage || '';
      const sol = s.game.faLoesung;
      solutionEl.innerHTML = '<span class="dq-m-sol-cap">Lösung</span>' +
        (sol ? '<span class="dq-m-sol-text">' + escapeHtml(sol.split('|').map((v) => v.trim()).filter(Boolean).join(' / ')) + '</span>'
             : '<span class="muted">– keine hinterlegt –</span>');
    } else {
      questionEl.textContent = '';
      solutionEl.innerHTML = '';
    }

    // Spielerliste: alle Spieler (auch ohne Antwort), Antworten nach Eingang sortiert
    const players = (s.participants || []).filter((p) => p.role === 'player');
    const answeredN = Object.keys(answers).length;
    acountEl.textContent = answeredN + ' / ' + players.length;
    bodyEl.innerHTML = '';
    if (players.length === 0) {
      bodyEl.innerHTML = '<p class="muted small">Noch keine Spieler verbunden.</p>';
      return;
    }
    const sorted = players.slice().sort((x, y) => {
      const ax = answers[x.id], ay = answers[y.id];
      if (ax && ay) return ax.at - ay.at;
      if (ax) return -1;
      if (ay) return 1;
      return 0;
    });
    const live = phase === 'question' || phase === 'reveal';
    sorted.forEach((p) => {
      const a = answers[p.id];
      const row = document.createElement('div');
      row.className = 'dq-m-prow fa-m-prow' + (a ? ' has ' + faVerdictClass(a.verdict) : '');
      row.innerHTML =
        '<span class="dev-dot' + (p.online ? ' online' : '') + '"><span class="led"></span></span>' +
        avatarChip(p) +
        '<span class="dq-m-pname">' + escapeHtml(p.name) + '</span>' +
        '<span class="dq-m-pguess">' + (a ? escapeHtml(a.text) : '—') + '</span>';
      if (a && live) {
        const btns = document.createElement('span');
        btns.className = 'fa-m-btns';
        // Erneuter Klick auf die aktive Bewertung setzt sie zurueck auf „offen".
        btns.appendChild(judgeBtn('✓', 'btn-success', a.verdict === true, 'Richtig',
          () => ctx.send({ type: 'master', action: 'faJudge', clientId: p.id, ok: a.verdict === true ? null : true })));
        btns.appendChild(judgeBtn('✗', 'btn-danger', a.verdict === false, 'Falsch',
          () => ctx.send({ type: 'master', action: 'faJudge', clientId: p.id, ok: a.verdict === false ? null : false })));
        if (phase === 'question') {
          btns.appendChild(judgeBtn('🔓', 'btn-ghost', false, 'Freigeben – Antwort verwerfen, Spieler darf neu antworten',
            () => ctx.send({ type: 'master', action: 'faRelease', clientId: p.id })));
        }
        row.appendChild(btns);
      }
      bodyEl.appendChild(row);
    });
  }

  return { update };
}
