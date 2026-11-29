'use strict';
// Master: Tab „Spiele & Konfig" – Spiel-/Profilauswahl, Konfig-Seite, Allgemein.

// ---------------------------------------------------------------------------
// MASTER – Tab "Spiele & Konfig"
// ---------------------------------------------------------------------------
function setupConfigTab() {
  $('config-back').addEventListener('click', async () => { if (await confirmLeaveConfig()) showGamesBrowse(); });
  // Sortiermodus der Spiele-Kachelliste umschalten (Server speichert den Modus).
  $('game-sort').addEventListener('change', () =>
    sendAdmin({ type: 'admin', action: 'setGameSort', sort: $('game-sort').value }));
  // Spielplan: neuen Schritt anhaengen (Default: erstes echtes Spiel, dessen aktuell
  // aktives Profil – fest eingetragen, damit jeder Schritt ein konkretes Profil hat).
  $('pl-add').addEventListener('click', () => {
    const steps = gatherPlaylistSteps();
    const firstGame = orderedGameIds().find((g) => g !== 'none') || '';
    if (firstGame) steps.push({ game: firstGame, profile: playlistDefaultProfile(firstGame) });
    plScrollTarget = steps.length - 1;   // neuen Schritt nach dem Rebuild ins Bild holen
    sendPlaylist(steps);
  });
  setupPlaylistTemplates();   // Spielplan-Vorlagen: Laden/Speichern/Löschen
  setupPlaylistQuickButtons();
  setupPlaylistCompact();
  // Aendert sich ein steuerndes Feld (z. B. Punkte-Modus), Sichtbarkeit neu bewerten.
  $('config-fields').addEventListener('change', applyFieldVisibility);
  // Schieberegler-Werte + Live-Vorschau bei jeder Eingabe mitziehen.
  $('config-fields').addEventListener('input', () => { refreshRangeLabels(); updateConfigPreview(); });
  $('config-fields').addEventListener('change', updateConfigPreview);
  $('profile-select').addEventListener('change', async () => {
    // Profilwechsel im Editor verwirft die aktuellen Eingaben -> nachfragen.
    if (!(await confirmLeaveConfig())) { $('profile-select').value = configProfile || ''; return; }
    loadProfileIntoFields($('profile-select').value);
  });
  $('profile-new').addEventListener('click', async () => {
    // Legt noch KEIN Profil an - leert nur den Editor auf ein Default-Preset ohne
    // Namen. Angelegt wird es erst beim „Profil speichern" (wie ein neuer Name im
    // Feld darunter). Ungespeicherte Aenderungen am bisherigen Profil gehen dabei
    // verloren -> vorher nachfragen, wie bei jedem anderen Profilwechsel.
    if (!(await confirmLeaveConfig())) return;
    $('profile-select').value = '';
    loadProfileIntoFields(null);
    $('profile-name').focus();
  });
  $('profile-activate').addEventListener('click', async () => {
    // Aktivieren laedt die Felder neu -> ungespeicherte Aenderungen wuerden verworfen.
    if (!(await confirmLeaveConfig())) return;
    const name = $('profile-select').value;
    sendAdmin({ type: 'admin', action: 'selectProfile', game: configGame, name });
  });
  $('profile-delete').addEventListener('click', async () => {
    const name = $('profile-select').value;
    if (!(await confirmModal('Profil „' + name + '" wirklich löschen?', { title: 'Profil löschen', okText: 'Löschen', danger: true }))) return;
    sendAdmin({ type: 'admin', action: 'deleteProfile', game: configGame, name });
  });
  $('profile-save').addEventListener('click', async () => {
    const name = $('profile-name').value.trim();
    if (!name) { setConfigMsg('Bitte einen Profilnamen angeben.'); return; }
    // Unvollstaendige Eintraege wuerden stillschweigend verworfen -> vorher warnen.
    const problems = gatherIncompleteEntries();
    if (problems.length) {
      const shown = problems.slice(0, 12);
      const more = problems.length > shown.length ? '\n… und ' + (problems.length - shown.length) + ' weitere' : '';
      const ok = await confirmModal(
        'Diese Einträge sind unvollständig und werden NICHT gespeichert:\n\n• ' + shown.join('\n• ') + more,
        { title: '⚠️ Unvollständige Einträge', okText: 'Trotzdem speichern', cancelText: 'Zurück zum Bearbeiten', danger: true });
      if (!ok) return;
    }
    // Nach dem Speichern im gerade gespeicherten Profil bleiben (auch bei „Speichern
    // unter neuem Namen"); das Aktiv-Flag bleibt unberuehrt (kein activate).
    configProfile = name;
    sendAdmin({ type: 'admin', action: 'saveProfile', game: configGame, name, settings: gatherConfigFields() });
  });
  // Browser schließen/neu laden mit ungespeicherten Konfig-Aenderungen -> Warnung.
  window.addEventListener('beforeunload', (e) => {
    if (isConfigDirty()) { e.preventDefault(); e.returnValue = ''; }
  });
  $('admin-save').addEventListener('click', () => {
    // Design/Theme leben im eigenen Design-Tab; hier nur Titel + Passwort.
    const settings = { title: $('set-title').value };
    const np = $('set-newpass').value;
    if (np) settings.newPassword = np;
    sendAdmin({ type: 'admin', action: 'settings', settings });
  });

  // Import/Export: Konfig-Fenster (ein Spiel) + Spiele-Tab (Gesamt-Backup).
  $('cfg-export-all').addEventListener('click', exportGameProfiles);
  $('cfg-export-one').addEventListener('click', exportCurrentProfile);
  $('cfg-import-file').addEventListener('change', () => importIntoConfigGame($('cfg-import-file')));
  $('backup-export').addEventListener('click', exportFullBackup);
  $('backup-import-file').addEventListener('change', () => importBackupFile($('backup-import-file')));
}

// ---------------------------------------------------------------------------
// Import/Export (JSON) – einzelnes Profil, alle Profile eines Spiels, oder ein
// Gesamt-Backup (alle Spiele + Titel/Design/Spielplan/Teams, kein Passwort).
// Export laeuft rein clientseitig (Daten liegen schon in latestAdmin/latestState);
// jeder Import geht ueber den Server, damit die vorhandenen Sanitizer greifen.
// ---------------------------------------------------------------------------
function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function todayStamp() { return new Date().toISOString().slice(0, 10); }

// Dateiname-taugliches Token aus einem Profilnamen (Umlaute/Sonderzeichen raus).
function safeFileToken(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'profil';
}

function exportEnvelope(kind, extra) {
  return Object.assign({ app: 'quiz-system', kind, version: 1, exportedAt: new Date().toISOString() }, extra);
}

// Exportiert nur das gerade im Editor geoeffnete Profil (inkl. ungespeicherter Aenderungen).
function exportCurrentProfile() {
  const name = $('profile-name').value.trim() || configProfile || 'Profil';
  const data = exportEnvelope('profile', { game: configGame, profileName: name, profile: gatherConfigFields() });
  downloadJson('quiz-' + configGame + '-profil-' + safeFileToken(name) + '-' + todayStamp() + '.json', data);
}

// Exportiert ALLE Profile des gerade geoeffneten Spiels.
function exportGameProfiles() {
  const gd = latestAdmin.games[configGame] || { activeProfile: '', profiles: {} };
  const data = exportEnvelope('game', { game: configGame, activeProfile: gd.activeProfile, profiles: gd.profiles });
  downloadJson('quiz-' + configGame + '-alle-profile-' + todayStamp() + '.json', data);
}

// Exportiert das Gesamt-Backup: alle Spiel-Profile + Titel/Design/Spielplan/Teams.
// Bewusst OHNE Admin-Passwort.
function exportFullBackup() {
  const data = exportEnvelope('full', {
    title: latestAdmin.global.title,
    theme: latestAdmin.global.theme,
    design: latestAdmin.global.design,
    teamMode: (latestState && latestState.game.teamMode) || false,
    teams: (latestState && latestState.game.teamDefs) || [],
    playlist: latestAdmin.playlist,
    playlistTemplates: latestAdmin.playlistTemplates || {},
    games: latestAdmin.games
  });
  downloadJson('quiz-backup-' + todayStamp() + '.json', data);
}

// Liest die vom Nutzer gewaehlte Datei als JSON ein; ruft cb(data, null) bei Erfolg
// bzw. cb(null, fehlermeldung) bei Problemen. Setzt den Datei-Input danach zurueck,
// damit dieselbe Datei erneut gewaehlt werden kann.
function readJsonFile(input, cb) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    let data;
    try { data = JSON.parse(reader.result); } catch (e) { cb(null, 'Keine gültige JSON-Datei.'); return; }
    cb(data, null);
  };
  reader.onerror = () => cb(null, 'Datei konnte nicht gelesen werden.');
  reader.readAsText(file);
}

// Import im Konfig-Fenster: nur fuer das gerade geoeffnete Spiel (configGame),
// akzeptiert eine Einzelprofil- oder eine Alle-Profile-Datei.
function importIntoConfigGame(input) {
  readJsonFile(input, async (data, err) => {
    if (err) { setConfigMsg(err); return; }
    if (!data || (data.kind !== 'profile' && data.kind !== 'game')) {
      setConfigMsg(data && data.kind === 'full'
        ? 'Das ist ein Gesamt-Backup – bitte im Spiele-Tab importieren.'
        : 'Unbekanntes Dateiformat.');
      return;
    }
    if (data.game && data.game !== configGame) {
      setConfigMsg('Diese Datei gehört zum Spiel „' + data.game + '", nicht zu „' + configGame + '".');
      return;
    }
    if (data.kind === 'profile') {
      const name = String(data.profileName || 'Importiert').trim().slice(0, 40) || 'Importiert';
      const gd = latestAdmin.games[configGame] || { profiles: {} };
      const msg = gd.profiles[name]
        ? 'Profil „' + name + '" ist bereits vorhanden und wird überschrieben. Importieren?'
        : 'Profil „' + name + '" importieren?';
      if (!(await confirmModal(msg, { title: 'Profil importieren', okText: 'Importieren' }))) return;
      configProfile = name;   // nach dem Import gleich dieses Profil zeigen
      sendAdmin({ type: 'admin', action: 'importProfiles', game: configGame, profiles: { [name]: data.profile } });
    } else {
      const gd = latestAdmin.games[configGame] || { profiles: {} };
      const names = Object.keys(data.profiles || {});
      const overlap = names.filter((n) => gd.profiles[n]).length;
      const msg = names.length + ' Profil(e) importieren' +
        (overlap ? ' – ' + overlap + ' vorhandene(s) wird/werden überschrieben' : '') + '. Fortfahren?';
      if (!(await confirmModal(msg, { title: 'Profile importieren', okText: 'Importieren' }))) return;
      sendAdmin({ type: 'admin', action: 'importProfiles', game: configGame, profiles: data.profiles });
    }
  });
}

// Import im Spiele-Tab: universell (Einzelprofil, Alle-Profile ODER Gesamt-Backup),
// Spiel wird aus der Datei selbst bestimmt (nicht an eine geoeffnete Konfig-Seite gebunden).
function importBackupFile(input) {
  readJsonFile(input, async (data, err) => {
    if (err) { setBackupMsg(err); return; }
    if (!data || !data.kind) { setBackupMsg('Unbekanntes Dateiformat.'); return; }
    if (data.kind === 'full') {
      const ok = await confirmModal(
        'Gesamt-Backup importieren? Titel, Design, Spielplan, Teams und alle Spiel-Profile werden zusammengeführt ' +
        '(gleicher Name überschreibt, alles andere bleibt erhalten). Das Admin-Passwort bleibt unverändert.',
        { title: 'Backup importieren', okText: 'Importieren' });
      if (!ok) return;
      sendAdmin({ type: 'admin', action: 'importFull', data });
    } else if (data.kind === 'game') {
      if (!GAMES[data.game]) { setBackupMsg('Unbekanntes Spiel „' + data.game + '".'); return; }
      const names = Object.keys(data.profiles || {});
      const ok = await confirmModal(
        'Profile für „' + GAMES[data.game].name + '" importieren (' + names.length + ' Stück, gleicher Name überschreibt)?',
        { title: 'Profile importieren', okText: 'Importieren' });
      if (!ok) return;
      sendAdmin({ type: 'admin', action: 'importProfiles', game: data.game, profiles: data.profiles });
    } else if (data.kind === 'profile') {
      if (!GAMES[data.game]) { setBackupMsg('Unbekanntes Spiel „' + data.game + '".'); return; }
      const name = String(data.profileName || 'Importiert').trim().slice(0, 40) || 'Importiert';
      const ok = await confirmModal(
        'Profil „' + name + '" für „' + GAMES[data.game].name + '" importieren?',
        { title: 'Profil importieren', okText: 'Importieren' });
      if (!ok) return;
      sendAdmin({ type: 'admin', action: 'importProfiles', game: data.game, profiles: { [name]: data.profile } });
    } else {
      setBackupMsg('Unbekanntes Dateiformat.');
    }
  });
}

function setBackupMsg(text) {
  const el = $('backup-msg'); if (el) el.textContent = text;
}

// --- Ansicht A: Spiel- & Profilauswahl -------------------------------------
// Zeigt die Spielauswahl (statt der Konfig-Seite) und baut die Kartenliste neu.
function showGamesBrowse() {
  configOpen = false;
  $('config-page').classList.add('hidden');
  $('games-browse').classList.remove('hidden');
  renderGamesTab();
}

// Sortierte Spiele-ID-Liste je nach gewaehltem Modus. „Kein Spiel" (none) steht
// bewusst immer ganz oben (nicht mitsortierbar).
function orderedGameIds() {
  const reals = Object.keys(GAMES).filter((g) => g !== 'none');
  const mode = (latestAdmin && latestAdmin.gameSort) || 'custom';
  let ordered;
  if (mode === 'alphaAsc' || mode === 'alphaDesc') {
    ordered = reals.slice().sort((a, b) => GAMES[a].name.localeCompare(GAMES[b].name, 'de'));
    if (mode === 'alphaDesc') ordered.reverse();
  } else if (mode === 'recent') {
    // Aktivierungs-Historie zuerst (zuletzt gespielt oben), dann noch nie gewaehlte.
    const hist = (latestAdmin.gamePlayed || []).filter((g) => reals.includes(g));
    ordered = hist.concat(reals.filter((g) => !hist.includes(g)));
  } else { // custom
    // Gespeicherte Reihenfolge; neue/unbekannte Spiele hinten anhaengen.
    const saved = (latestAdmin.gameOrder || []).filter((g) => reals.includes(g));
    ordered = saved.concat(reals.filter((g) => !saved.includes(g)));
  }
  return ['none'].concat(ordered);
}

// Kartenliste: aktives Spiel + Profil waehlen. Konfig-Details nur ueber „Konfigurieren".
function renderGamesTab() {
  if (!latestAdmin) return;
  if (gameDragActive) return;           // laufendes Umsortieren nicht durch Rebuild stoeren
  const list = $('game-list');
  list.innerHTML = '';
  const activeGame = latestAdmin.activeGame;

  const mode = (latestAdmin.gameSort) || 'custom';
  const sortSel = $('game-sort');
  if (sortSel && sortSel.value !== mode) sortSel.value = mode;
  const draggable = mode === 'custom';
  $('game-sort-hint').classList.toggle('hidden', !draggable);

  const order = orderedGameIds();
  order.forEach((gid) => {
    const g = GAMES[gid];
    const isActive = activeGame === gid;
    const card = document.createElement('div');
    card.className = 'game-card' + (isActive ? ' active' : '');
    card.dataset.gid = gid;

    // Zieh-Griff nur im „Eigene Reihenfolge"-Modus und nur fuer echte Spiele
    // (nicht fuer „Kein Spiel", das fix oben bleibt).
    if (draggable && gid !== 'none') {
      card.appendChild(dragHandle((e) => startGameDrag(e, card, list), 'game-drag-handle'));
    }

    const info = document.createElement('div');
    info.className = 'game-card-head';
    info.innerHTML =
      '<span class="game-emoji">' + g.emoji + '</span>' +
      '<span class="game-info"><span class="game-name">' + escapeHtml(g.name) +
      (isActive ? ' <span class="active-badge">aktiv</span>' : '') + '</span>' +
      '<span class="game-desc muted small">' + escapeHtml(g.desc) + '</span></span>';
    card.appendChild(info);

    const btns = document.createElement('div');
    btns.className = 'game-card-btns';

    if (!isActive) {
      const actBtn = document.createElement('button');
      actBtn.className = 'btn btn-primary small';
      actBtn.textContent = 'Aktiv setzen';
      actBtn.addEventListener('click', () => sendAdmin({ type: 'admin', action: 'selectGame', game: gid }));
      btns.appendChild(actBtn);
    }

    if (!g.noConfig) {
      // Profil-Schnellauswahl (aktiviert Profil sofort)
      const gd = latestAdmin.games[gid] || { activeProfile: '', profiles: {} };
      const profWrap = document.createElement('label');
      profWrap.className = 'game-prof';
      profWrap.appendChild(document.createTextNode('Profil'));
      const sel = document.createElement('select');
      Object.keys(gd.profiles).forEach((n) => {
        const opt = document.createElement('option');
        opt.value = n; opt.textContent = n;
        if (n === gd.activeProfile) opt.selected = true;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', () =>
        sendAdmin({ type: 'admin', action: 'selectProfile', game: gid, name: sel.value }));
      profWrap.appendChild(sel);
      btns.appendChild(profWrap);

      const cfgBtn = document.createElement('button');
      cfgBtn.className = 'btn btn-ghost small';
      cfgBtn.textContent = '⚙️ Konfigurieren';
      cfgBtn.addEventListener('click', () => openConfigPage(gid));
      btns.appendChild(cfgBtn);
    }

    card.appendChild(btns);
    list.appendChild(card);
  });

  renderPlaylistEditor();
}

// Umsortieren der Spiele-Kacheln per Drag & Drop (gemeinsamer Baustein, sortable.js).
// „Kein Spiel" ist kein sortierbares Element und bleibt fix oben. Nach dem Ablegen
// geht die neue Reihenfolge an den Server (action 'setGameOrder').
function startGameDrag(e, card, list) {
  startDragSort(e, {
    item: card,
    list,
    itemSelector: '.game-card:not([data-gid="none"])',
    onStart: () => { gameDragActive = true; },
    onDrop: (from, to) => {
      gameDragActive = false;
      if (from === to) return;
      const order = Array.from(list.querySelectorAll('.game-card'))
        .map((c) => c.dataset.gid).filter((g) => g && g !== 'none');
      sendAdmin({ type: 'admin', action: 'setGameOrder', order });
    }
  });
}

// --- Ansicht B: Konfig-Seite (nur ueber „Konfigurieren" erreichbar) --------
function openConfigPage(gid) {
  if (!GAMES[gid] || GAMES[gid].noConfig) return;
  configGame = gid;
  configOpen = true;
  configProfile = null;    // frisch geoeffnet -> aktives Profil des Spiels zeigen
  $('games-browse').classList.add('hidden');
  $('config-page').classList.remove('hidden');
  renderConfigPanel();     // Profil-Auswahl + Felder aufbauen
  window.scrollTo(0, 0);
}

// Allgemein-Formular aus dem gespeicherten Stand fuellen. Wird beim Betreten des
// Allgemein-Tabs aufgerufen (nicht bei jedem Broadcast), damit laufende Eingaben
// nicht ueberschrieben werden.
function populateGeneralForm() {
  if (!latestAdmin) return;
  $('set-title').value = latestAdmin.global.title;
  $('set-newpass').value = '';
}

function renderConfigPanel() {
  const g = GAMES[configGame];
  const gd = latestAdmin.games[configGame] || { activeProfile: '', profiles: {} };
  $('config-game-emoji').textContent = g.emoji;
  $('config-game-name').textContent = g.name + ' – Konfiguration';

  // Profil-Auswahl fuellen
  const sel = $('profile-select');
  const names = Object.keys(gd.profiles);
  sel.innerHTML = '';
  names.forEach((n) => {
    const opt = document.createElement('option');
    opt.value = n;
    opt.textContent = n + (n === gd.activeProfile ? '  ★ (aktiv)' : '');
    sel.appendChild(opt);
  });
  // Bevorzugt das gerade bearbeitete Profil (bleibt nach dem Speichern erhalten),
  // sonst das aktive, sonst das erste. So faellt man nach dem Speichern NICHT auf
  // das aktive Profil zurueck.
  const chosen = names.includes(configProfile) ? configProfile
    : (names.includes(gd.activeProfile) ? gd.activeProfile : names[0]);
  sel.value = chosen;

  // Felder-Container aufbauen
  const fc = $('config-fields');
  fc.innerHTML = '';
  // Optionale Live-Vorschau des Spiels (GAMES.<id>.preview), klebt beim Scrollen oben.
  if (g.preview) {
    const pv = document.createElement('div');
    pv.className = 'cfg-preview';
    pv.innerHTML = '<div class="muted small">Live-Vorschau (Bildschirm)</div><div id="config-preview"></div>';
    fc.appendChild(pv);
  }
  g.fields.forEach((f) => {
    // Multiple-Choice-Fragen: eigener strukturierter Editor (kein <label>/<input>).
    if (f.type === 'mcq') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildMcqEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Zuordnungs-Paare: eigener Editor (links + rechts, leere Seite = Falle).
    if (f.type === 'pairs') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildPairsEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Falsche-Wörter-Liste: eigener Editor (Wort + Haken „passt nicht").
    if (f.type === 'wordflags') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildWfEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Wahr/Falsch-Aussagen: eigener Editor (Aussage + Haken „ist wahr").
    if (f.type === 'truefalse') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildTfEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Detektivquiz-Fälle: eigener Editor (Lösung + Hinweise je Fall).
    if (f.type === 'cases') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildCasesEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Freie-Antwort-Fragen: eigener Editor (Frage + optionale Lösung).
    if (f.type === 'faq') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildFaqEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Reihenfolge-Quiz-Fragen: eigener Editor (Frage + Elemente in richtiger Reihenfolge).
    if (f.type === 'roq') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildRoqEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Schätzfragen: eigener Editor (Frage + Lösung + Einheit + optional Min/Max/Schritt).
    if (f.type === 'estq') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildEstqEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Audioquiz-Runden: eigener Editor (Lösung + Audiodatei/Upload + Ausschnitt-Längen).
    if (f.type === 'audioq') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildAudioqEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Bildwahl: Kacheln der hochgeladenen Bilder + Upload (ein Dateiname).
    if (f.type === 'bildwahl') {
      const wrap = document.createElement('div');
      wrap.className = 'cfg-field';
      const cap = document.createElement('div');
      cap.className = 'muted small';
      cap.textContent = f.label;
      wrap.appendChild(cap);
      const editor = document.createElement('div');
      editor.id = 'cfg-' + f.key;
      buildBildwahlEditor(editor);
      wrap.appendChild(editor);
      fc.appendChild(wrap);
      return;
    }
    // Schieberegler: Beschriftung + Regler + aktueller Wert (wie .slider-row im Design-Tab).
    if (f.type === 'range') {
      const row = document.createElement('div');
      row.className = 'slider-row cfg-slider';
      const lab = document.createElement('label');
      lab.textContent = f.label;
      lab.htmlFor = 'cfg-' + f.key;
      const inp = document.createElement('input');
      inp.type = 'range'; inp.id = 'cfg-' + f.key;
      if (f.min != null) inp.min = f.min;
      if (f.max != null) inp.max = f.max;
      if (f.step != null) inp.step = f.step;
      const sv = document.createElement('span');
      sv.className = 'sv';
      sv.dataset.rangeFor = f.key;
      sv.dataset.unit = f.unit || '';
      row.appendChild(lab); row.appendChild(inp); row.appendChild(sv);
      fc.appendChild(row);
      return;
    }
    const label = document.createElement('label');
    label.className = f.type === 'bool' ? 'cfg-row' : 'cfg-field';
    if (f.type === 'bool') {
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.id = 'cfg-' + f.key;
      label.appendChild(cb);
      label.appendChild(document.createTextNode(' ' + f.label));
    } else {
      label.appendChild(document.createTextNode(f.label));
      let inp;
      if (f.type === 'list') {
        inp = document.createElement('textarea');
        inp.rows = f.rows || 8;
        if (f.placeholder) inp.placeholder = f.placeholder;
      } else if (f.type === 'text') {
        inp = document.createElement('input');
        inp.type = 'text';
        if (f.maxlength != null) inp.maxLength = f.maxlength;
        if (f.placeholder) inp.placeholder = f.placeholder;
      } else if (f.type === 'select') {
        inp = document.createElement('select');
        (f.options || []).forEach((o) => {
          const opt = document.createElement('option');
          opt.value = o.value;
          opt.textContent = o.label;
          inp.appendChild(opt);
        });
      } else {
        inp = document.createElement('input');
        inp.type = 'number';
        if (f.min != null) inp.min = f.min;
        if (f.max != null) inp.max = f.max;
        if (f.step != null) inp.step = f.step;
      }
      inp.id = 'cfg-' + f.key;
      label.appendChild(inp);
    }
    fc.appendChild(label);
  });

  loadProfileIntoFields(chosen);
  setConfigMsg('');
}

function loadProfileIntoFields(name) {
  const g = GAMES[configGame];
  const gd = latestAdmin.games[configGame] || { profiles: {} };
  const data = Object.assign({}, g.defaults, gd.profiles[name] || {});
  g.fields.forEach((f) => {
    const el = $('cfg-' + f.key);
    if (!el) return;
    if (f.type === 'bool') el.checked = !!data[f.key];
    else if (f.type === 'list') el.value = Array.isArray(data[f.key]) ? data[f.key].join('\n') : (data[f.key] || '');
    else if (f.type === 'mcq') setMcqData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'wordflags') setWfData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'truefalse') setTfData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'pairs') setPairsData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'cases') setCasesData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'roq') setRoqData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'faq') setFaqData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'estq') setEstqData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'audioq') setAudioqData(el, Array.isArray(data[f.key]) ? data[f.key] : []);
    else if (f.type === 'bildwahl') setBildwahlData(el, typeof data[f.key] === 'string' ? data[f.key] : '');
    else el.value = data[f.key] != null ? data[f.key] : '';
  });
  $('profile-name').value = name || '';
  applyFieldVisibility();   // Felder mit showIf gleich passend ein-/ausblenden
  refreshRangeLabels();
  updateConfigPreview();
  configProfile = name || null;   // gerade bearbeitetes Profil merken
  configBaseline = configSnapshot();   // Ausgangsstand fuer die „ungespeichert"-Pruefung
}

// Generische Feld-Sichtbarkeit: Ein Feld mit `showIf: { key, value }` (oder
// `values: [...]`) wird nur gezeigt, wenn das steuernde Feld gerade den passenden
// Wert hat. Der steuernde Wert wird direkt aus dem DOM gelesen, umgeschaltet wird
// der aeusserste Feld-Container (direktes Kind von #config-fields). Versteckte
// Felder bleiben im DOM, ihre Werte werden also weiter mitgespeichert.
function applyFieldVisibility() {
  const g = GAMES[configGame];
  if (!g) return;
  const fc = $('config-fields');
  if (!fc) return;
  g.fields.forEach((f) => {
    if (!f.showIf) return;
    const ctrl = $('cfg-' + f.showIf.key);
    if (!ctrl) return;
    const cur = ctrl.type === 'checkbox' ? ctrl.checked : ctrl.value;
    const want = f.showIf.values ? f.showIf.values.includes(cur) : cur === f.showIf.value;
    let node = $('cfg-' + f.key);
    while (node && node.parentElement !== fc) node = node.parentElement;
    if (node) node.classList.toggle('hidden', !want);
  });
}

// Schnappschuss des Editors (Profilname + alle Felder) als Vergleichsbasis.
function configSnapshot() {
  try {
    return JSON.stringify({ name: $('profile-name').value, fields: gatherConfigFields() });
  } catch (e) { return null; }
}

// true, wenn die Konfig-Seite offen ist und sich die Felder seit dem Laden geaendert haben.
function isConfigDirty() {
  return configOpen && configBaseline != null && configSnapshot() !== configBaseline;
}

// Rueckfrage vor dem Verlassen/Wechseln, falls ungespeicherte Aenderungen bestehen.
// Gibt IMMER ein Promise<boolean> zurueck (true = fortfahren erlaubt).
function confirmLeaveConfig() {
  if (!isConfigDirty()) return Promise.resolve(true);
  return confirmModal('Es gibt ungespeicherte Änderungen. Wirklich verwerfen?', {
    title: 'Seite verlassen?', okText: 'Verwerfen', cancelText: 'Weiter bearbeiten', danger: true
  });
}

function gatherConfigFields() {
  const g = GAMES[configGame];
  const out = {};
  g.fields.forEach((f) => {
    const el = $('cfg-' + f.key);
    if (!el) return;
    if (f.type === 'bool') out[f.key] = el.checked;
    else if (f.type === 'list') out[f.key] = el.value.split('\n').map((w) => w.trim()).filter(Boolean);
    else if (f.type === 'text' || f.type === 'select') out[f.key] = el.value;
    else if (f.type === 'mcq') out[f.key] = getMcqData(el);
    else if (f.type === 'wordflags') out[f.key] = getWfData(el);
    else if (f.type === 'truefalse') out[f.key] = getTfData(el);
    else if (f.type === 'pairs') out[f.key] = getPairsData(el);
    else if (f.type === 'cases') out[f.key] = getCasesData(el);
    else if (f.type === 'roq') out[f.key] = getRoqData(el);
    else if (f.type === 'faq') out[f.key] = getFaqData(el);
    else if (f.type === 'estq') out[f.key] = getEstqData(el);
    else if (f.type === 'audioq') out[f.key] = getAudioqData(el);
    else if (f.type === 'bildwahl') out[f.key] = getBildwahlData(el);
    else out[f.key] = parseInt(el.value, 10);
  });
  return out;
}

// Sammelt die Hinweise zu unvollstaendigen Eintraegen aller strukturierten Editoren.
function gatherIncompleteEntries() {
  const out = [];
  GAMES[configGame].fields.forEach((f) => {
    const el = $('cfg-' + f.key);
    if (!el) return;
    findIncompleteEntries(f.type, el).forEach((m) => out.push(m));
  });
  return out;
}

function setConfigMsg(text) {
  const el = $('config-msg'); if (el) el.textContent = text;
}

// Nach einem Audio-Upload/-Löschen (handleAdminResult): die Audio-Dropdowns im offenen
// Audioquiz-Editor auffrischen. Bei Upload wird die neue Datei der wartenden Zeile
// zugewiesen; bei Löschen nur die Auswahl neu aufgebaut. Ohne offenen Editor egal.
function onAudioListChanged(name) {
  const fc = $('config-fields');
  if (!fc) return;
  const editor = fc.querySelector('.audioq-editor');
  if (!editor) return;
  if (name) audioqApplyNewFile(editor, name);
  else { syncAudioqFromDom(editor); renderAudioqEditor(editor); }
}

// ---------------------------------------------------------------------------
// Spielplan (Playlist) – Editor im Spiele-Tab + gemeinsame Anzeige-Helfer
// ---------------------------------------------------------------------------

// Anzeige-Infos eines Schritts (Emoji, Spielname, Profil-Text). Genutzt von
// Editor + Run-Leiste.
function playlistStepLabel(step) {
  const g = GAMES[step.game];
  const emoji = g ? g.emoji : '❓';
  const name = g ? g.name : step.game;
  const profile = step.profile || '';
  const profileText = profile || '–';
  return { emoji, name, profile, profileText };
}

// Vorgabe-Profil fuer einen neuen/umgestellten Schritt: das aktive Profil des
// Spiels, sonst dessen erstes Profil (jeder Schritt braucht ein konkretes Profil).
function playlistDefaultProfile(gameId) {
  const gd = latestAdmin && latestAdmin.games[gameId];
  if (!gd) return '';
  if (gd.activeProfile && gd.profiles[gd.activeProfile]) return gd.activeProfile;
  return Object.keys(gd.profiles)[0] || '';
}

// Schnell-Buttons fuer Zwischenschritte neben „＋ Schritt hinzufügen".
// Beide nutzen die Bildanzeige (`bild`): ein `none`/Standby-Schritt ist im Spielplan
// nicht erlaubt (sanitizePlaylist verwirft ihn), und ein eigenes Pause-Spiel waere
// ein neues Server-Spiel. Pause = Bild-Folie mit Profil „Pause" (falls angelegt,
// Gross-/Kleinschreibung egal), sonst Vorgabe-Profil – plus Notiz „⏸️ Pause".
function setupPlaylistQuickButtons() {
  $('pl-add-bild').addEventListener('click', () =>
    appendPlaylistStep({ game: 'bild', profile: playlistDefaultProfile('bild') }));
  $('pl-add-pause').addEventListener('click', () =>
    appendPlaylistStep({ game: 'bild', profile: playlistPauseProfile(), note: '⏸️ Pause' }));
}

// Bildanzeige-Profil fuer die Pause: eines namens „Pause", sonst das Vorgabe-Profil.
function playlistPauseProfile() {
  const gd = latestAdmin && latestAdmin.games.bild;
  const named = gd && Object.keys(gd.profiles || {}).find((n) => n.trim().toLowerCase() === 'pause');
  return named || playlistDefaultProfile('bild');
}

// Einen Schritt hinten anhaengen, ins Bild holen und an den Server schicken.
function appendPlaylistStep(step) {
  if (!latestAdmin || !latestAdmin.games[step.game]) return;
  const steps = gatherPlaylistSteps();
  steps.push(step);
  plScrollTarget = steps.length - 1;
  sendPlaylist(steps);
}

// Aktuelle Schritt-Liste aus dem Editor-DOM lesen.
function gatherPlaylistSteps() {
  const cont = $('pl-steps');
  if (!cont) return [];
  const pos = (latestAdmin && latestAdmin.playlist) ? latestAdmin.playlist.pos : -1;
  return Array.from(cont.querySelectorAll('.pl-step-row')).map((row) => {
    const st = {
      game: row.querySelector('.pl-game').value,
      profile: row.querySelector('.pl-profile').value,
      note: row._plNote || ''
    };
    // Laufenden Schritt markieren (nicht aufzaehlbar: geht weder ins JSON noch in
    // Object.assign-Kopien wie beim Duplizieren), sendPlaylist() leitet daraus `pos` ab.
    if (pos >= 0 && row._plIdx === pos) Object.defineProperty(st, '_plActive', { value: true });
    if (plSelected >= 0 && row._plIdx === plSelected) Object.defineProperty(st, '_plSel', { value: true });
    return st;
  });
}

// Ganzen Spielplan an den Server schicken (Server sanitisiert + broadcastet zurueck).
// Index der Zeile, die nach dem naechsten Rebuild in den sichtbaren Bereich der
// (scrollbaren) Liste gerollt wird (neuer/verschobener Schritt), sonst null.
let plScrollTarget = null;
// Index der ausgewaehlten (zuletzt verschobenen) Zeile, -1 = keine. Bleibt ueber den
// Rebuild erhalten, bis woanders hingeklickt wird.
let plSelected = -1;

function sendPlaylist(steps) {
  const msg = { type: 'admin', action: 'playlistSet', steps };
  // Lief ein Schritt, wandert `pos` mit ihm (Umsortieren, Einfuegen, Loeschen davor).
  // Wurde der laufende Schritt selbst geloescht -> -1 (vom Plan geloest).
  const pos = (latestAdmin && latestAdmin.playlist) ? latestAdmin.playlist.pos : -1;
  if (pos >= 0) msg.pos = steps.findIndex((st) => st && st._plActive);
  // Ausgewaehlte Zeile (nach Drag & Drop / ▲▼) wandert ebenso mit; geloescht -> keine Auswahl.
  if (plSelected >= 0) plSelected = steps.findIndex((st) => st && st._plSel);
  sendAdmin(msg);
}

// Editor neu aufbauen – signaturbasiert, damit ein offener Broadcast (z. B. ein
// Buzz) den gerade geoeffneten Dropdown nicht schliesst/zuruecksetzt.
function renderPlaylistEditor() {
  const cont = $('pl-steps');
  if (!cont || !latestAdmin) return;
  if (plDragActive) return;   // laufendes Drag & Drop nicht durch Rebuild stoeren
  const pl = latestAdmin.playlist || { steps: [], pos: -1 };
  // Signatur aus Schritten UND den verfuegbaren Optionen (Spiel-Reihenfolge +
  // Profilnamen je Spiel), damit neue/geloeschte Profile sofort in den Dropdowns
  // erscheinen – nicht erst nach dem Neuladen der Seite.
  const opts = orderedGameIds().filter((g) => g !== 'none')
    .map((g) => [g, Object.keys((latestAdmin.games[g] || {}).profiles || {})]);
  const sig = JSON.stringify([pl.steps, opts]);
  if (cont._plSig === sig) { plMarkActive(cont, pl.pos); plApplySelection(cont); return; }   // nichts geaendert -> DOM stehen lassen
  cont._plSig = sig;
  // Liste ist hoehenbegrenzt + scrollbar: Scrollposition ueber den Rebuild retten.
  const keepScroll = cont.scrollTop;
  cont.innerHTML = '';

  if (pl.steps.length === 0) {
    cont.innerHTML = '<p class="muted small pl-empty">Noch keine Schritte. Mit „＋ Schritt hinzufügen" den ersten anlegen.</p>';
    return;
  }

  const realGames = orderedGameIds().filter((g) => g !== 'none');
  pl.steps.forEach((step, i) => {
    const row = document.createElement('div');
    row.className = 'pl-step-row';
    row._plNote = step.note || '';
    row._plIdx = i;                  // Index beim Rebuild – damit `pos` beim Umsortieren mitwandert   // Notiz haengt am Row-Element (gatherPlaylistSteps)
    row.appendChild(createPlaylistDragHandle(row, cont));

    const num = document.createElement('span');
    num.className = 'pl-step-num';
    num.textContent = (i + 1);
    row.appendChild(num);
    plCompactDecorateRow(row, step, i);   // Kompaktmodus: Textzeile + Aufklappen

    // Spiel-Auswahl
    const gameSel = document.createElement('select');
    gameSel.className = 'pl-game';
    realGames.forEach((gid) => {
      const opt = document.createElement('option');
      opt.value = gid;
      opt.textContent = GAMES[gid].emoji + ' ' + GAMES[gid].name;
      if (gid === step.game) opt.selected = true;
      gameSel.appendChild(opt);
    });
    // Spielwechsel: Profil auf das Vorgabe-Profil des neuen Spiels setzen.
    gameSel.addEventListener('change', () => {
      const steps = gatherPlaylistSteps();
      if (steps[i]) steps[i].profile = playlistDefaultProfile(steps[i].game);
      sendPlaylist(steps);
    });
    row.appendChild(gameSel);

    // Profil-Auswahl (Pflicht – kein „aktives Profil"-Platzhalter)
    const profSel = document.createElement('select');
    profSel.className = 'pl-profile';
    const gd = latestAdmin.games[step.game] || { profiles: {} };
    Object.keys(gd.profiles).forEach((n) => {
      const opt = document.createElement('option');
      opt.value = n; opt.textContent = n;
      if (n === step.profile) opt.selected = true;
      profSel.appendChild(opt);
    });
    profSel.addEventListener('change', () => sendPlaylist(gatherPlaylistSteps()));
    row.appendChild(profSel);

    // Notiz + Umsortieren + Loeschen
    const ctrls = document.createElement('div');
    ctrls.className = 'pl-step-ctrls';
    const noteBtn = document.createElement('button');
    noteBtn.className = 'btn btn-ghost small pl-note-btn' + (step.note ? ' has-note' : '');
    noteBtn.textContent = '📝';
    noteBtn.title = step.note ? ('Notiz: ' + step.note) : 'Notiz hinzufügen';
    noteBtn.addEventListener('click', async () => {
      const info = playlistStepLabel(step);
      const text = await noteModal('Notiz · Schritt ' + (i + 1) + ' (' + info.name + ')', row._plNote);
      if (text === null) return;
      const steps = gatherPlaylistSteps();
      if (steps[i]) steps[i].note = text;
      sendPlaylist(steps);
    });
    ctrls.appendChild(noteBtn);
    ctrls.appendChild(createPlaylistDupButton(i, pl.steps.length));
    const up =document.createElement('button');
    up.className = 'btn btn-ghost small'; up.textContent = '▲'; up.title = 'Nach oben';
    up.disabled = i === 0;
    up.addEventListener('click', () => movePlaylistStep(i, i - 1));
    const down = document.createElement('button');
    down.className = 'btn btn-ghost small'; down.textContent = '▼'; down.title = 'Nach unten';
    down.disabled = i === pl.steps.length - 1;
    down.addEventListener('click', () => movePlaylistStep(i, i + 1));
    const del = document.createElement('button');
    del.className = 'btn btn-ghost small danger-text'; del.textContent = '✕'; del.title = 'Schritt entfernen';
    del.addEventListener('click', () => {
      const steps = gatherPlaylistSteps();
      const before = steps.map((st) => Object.assign({}, st));   // Snapshot fuer Rueckgaengig
      steps.splice(i, 1);
      plCompactFollowDelete(i);
      sendPlaylist(steps);
      showPlaylistUndo(before, i);
    });
    ctrls.appendChild(up); ctrls.appendChild(down); ctrls.appendChild(del);
    row.appendChild(ctrls);
    plAddJumpButton(row, num, i);

    cont.appendChild(row);
    cont.appendChild(createPlaylistInsertPoint(i + 1));   // Einfuegestelle nach dieser Zeile
  });

  cont.scrollTop = keepScroll;
  plMarkActive(cont, pl.pos);
  plApplySelection(cont);
  if (plScrollTarget !== null) {
    // Nur Schritt-Zeilen zaehlen (dazwischen liegen die Einfuegestellen).
    const target = cont.querySelectorAll('.pl-step-row')[plScrollTarget];
    plScrollTarget = null;
    if (target) {
      // Nur innerhalb der Liste rollen (scrollIntoView wuerde auch die Seite bewegen).
      const top = target.offsetTop;   // relativ zu #pl-steps (position: relative)
      if (top < cont.scrollTop) cont.scrollTop = top;
      else if (top + target.offsetHeight > cont.scrollTop + cont.clientHeight) {
        cont.scrollTop = top + target.offsetHeight - cont.clientHeight;
      }
    }
  }
}

// --- Rueckgaengig nach dem Loeschen eines Schritts ---------------------------
// Toast „Schritt X (Spiel) entfernt · ↶ Rückgängig" (~6 s). Rueckgaengig schickt den
// Steps-Stand von vor dem Loeschen samt passendem `pos` (der Server behaelt beim
// playlistSet sonst den alten Index, der nach dem Loeschen evtl. verrutscht/-1 ist).
const PL_UNDO_MS = 6000;
let plUndoToast = null;

function showPlaylistUndo(before, index) {
  if (plUndoToast) plUndoToast.remove();   // nur ein Rueckgaengig gleichzeitig
  const step = before[index];
  const posBefore = (latestAdmin && latestAdmin.playlist) ? latestAdmin.playlist.pos : -1;
  const el = showToast('', 'info pl-undo-toast', PL_UNDO_MS);
  const txt = document.createElement('span');
  txt.textContent = 'Schritt ' + (index + 1) + ' (' + playlistStepLabel(step).name + ') entfernt';
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'pl-undo-btn'; btn.textContent = '↶ Rückgängig';
  btn.addEventListener('click', () => {
    el.remove();
    if (plUndoToast === el) plUndoToast = null;
    const cur = (latestAdmin && latestAdmin.playlist) ? latestAdmin.playlist.pos : -1;
    sendPlaylistRestore(before, playlistUndoPos(posBefore, cur, index));
    plScrollTarget = index;   // wiederhergestellten Schritt ins Bild holen
  });
  el.appendChild(txt); el.appendChild(btn);
  plUndoToast = el;
  setTimeout(() => { if (plUndoToast === el) plUndoToast = null; }, PL_UNDO_MS);
}

// Welcher `pos` gehoert zum wiederhergestellten Plan? Steht der Server-pos noch auf
// einem Wert, den das Loeschen selbst hinterlassen hat (unveraendert, um eins
// verschoben oder -1), gilt wieder der alte pos. Wurde seither weitergeschaltet,
// den neuen pos (Index im gekuerzten Plan) auf den vollen Plan umrechnen.
function playlistUndoPos(posBefore, cur, index) {
  const shifted = posBefore > index ? posBefore - 1 : posBefore;
  if (cur === -1 || cur === posBefore || cur === shifted) return posBefore;
  return cur >= index ? cur + 1 : cur;
}

function sendPlaylistRestore(steps, pos) {
  sendAdmin({ type: 'admin', action: 'playlistSet', steps, pos });
}

// „Einfuegen nach": schmale Linie mit ＋ zwischen den Zeilen (bzw. nach der letzten).
// Klick fuegt an Index `at` einen neuen Schritt ein – Spiel/Profil vom vorherigen
// Schritt uebernommen, sonst erstes Spiel mit Vorgabe-Profil. Kein .pl-step-row,
// damit gatherPlaylistSteps() die Einfuegestellen ignoriert.
function createPlaylistInsertPoint(at) {
  const ins = document.createElement('button');
  ins.type = 'button';
  ins.className = 'pl-insert';
  ins.title = 'Schritt hier einfügen';
  ins.setAttribute('aria-label', 'Schritt nach Schritt ' + at + ' einfügen');
  ins.innerHTML = '<span class="pl-insert-plus">+</span>';
  ins.addEventListener('click', () => insertPlaylistStep(at));
  return ins;
}

function insertPlaylistStep(at) {
  const steps = gatherPlaylistSteps();
  const prev = steps[at - 1];
  let step;
  if (prev && prev.game) step = { game: prev.game, profile: prev.profile };
  else {
    const firstGame = orderedGameIds().find((g) => g !== 'none') || '';
    if (!firstGame) return;
    step = { game: firstGame, profile: playlistDefaultProfile(firstGame) };
  }
  steps.splice(at, 0, step);
  plScrollTarget = at;   // neuen Schritt nach dem Rebuild ins Bild holen
  sendPlaylist(steps);
}

// ---- Aktiver Spielplan-Schritt im Editor ------------------------------------
// Laeuft ausserhalb des signaturbasierten Rebuilds bei jedem Aufruf, damit ein
// „▶ Nächstes" nur Klassen umschaltet und offene Dropdowns nicht neu gebaut werden.
// Zeile pos = .pl-active (Akzentrahmen + „läuft"-Badge), Zeilen davor = .pl-done.
function plMarkActive(cont, pos) {
  const rows = cont.querySelectorAll('.pl-step-row');
  // Ueber den Index beim letzten Rebuild (_plIdx) zuordnen, nicht ueber die DOM-
  // Reihenfolge: nach einem Drag & Drop ist das DOM schon umsortiert, `pos` aber
  // noch der alte Server-Stand – sonst springt „läuft"/abgeblasst kurz auf eine
  // falsche Zeile und wieder zurueck.
  let activeRow = null;
  rows.forEach((row, i) => {
    const idx = Number.isInteger(row._plIdx) ? row._plIdx : i;
    row.classList.toggle('pl-active', idx === pos);
    row.classList.toggle('pl-done', pos >= 0 && idx < pos);
    if (idx === pos) activeRow = row;
    const jump = row.querySelector('.pl-jump-btn');
    if (jump) jump.disabled = idx === pos;
  });
  // Beim Oeffnen des Tabs (Liste wird sichtbar) die aktive Zeile ins Bild rollen.
  const visible = cont.offsetParent !== null;
  if (visible && !cont._plWasVisible && activeRow) plScrollRowIntoView(cont, activeRow);
  cont._plWasVisible = visible;
}

// Zeile nur innerhalb der scrollbaren Liste ins Bild holen (nicht die Seite bewegen).
function plScrollRowIntoView(cont, row) {
  const top = row.offsetTop;   // relativ zu #pl-steps (position: relative)
  if (top < cont.scrollTop) cont.scrollTop = top;
  else if (top + row.offsetHeight > cont.scrollTop + cont.clientHeight) {
    cont.scrollTop = top + row.offsetHeight - cont.clientHeight;
  }
}

// „läuft"-Badge hinter der Nummer + „▶ Hierhin springen" in den Zeilen-Controls.
// Springen sendet playlistGoto wie die Schritt-Chips der Run-Leiste (core.js).
function plAddJumpButton(row, num, i) {
  const badge = document.createElement('span');
  badge.className = 'pl-live-badge';
  badge.textContent = 'läuft';
  num.after(badge);
  const jump = document.createElement('button');
  jump.className = 'btn btn-ghost small pl-jump-btn';
  jump.textContent = '▶';
  jump.title = 'Hierhin springen (Schritt ' + (i + 1) + ' starten)';
  jump.addEventListener('click', () => send({ type: 'admin', action: 'playlistGoto', index: i }));
  const ctrls = row.querySelector('.pl-step-ctrls');
  if (ctrls) ctrls.insertBefore(jump, ctrls.firstChild);
}

// --- Spielplan: Schritte per Drag & Drop umsortieren -----------------------
// Gemeinsamer Baustein startDragSort() (sortable.js). Die Einfuegestelle hinter
// jeder Zeile wandert mit (companions), so bleibt das Layout beim Ziehen gleich.
// Waehrend des Ziehens/Einrastens blockt plDragActive den Rebuild.
let plDragActive = false;

function createPlaylistDragHandle(row, cont) {
  return dragHandle((e) => startPlaylistDrag(e, row, cont), 'pl-drag-handle');
}

function startPlaylistDrag(e, row, cont) {
  startDragSort(e, {
    item: row,
    list: cont,
    itemSelector: '.pl-step-row',
    companions: (r) => (r.nextElementSibling && r.nextElementSibling.classList.contains('pl-insert')
      ? [r.nextElementSibling] : []),
    onStart: () => { plDragActive = true; },
    onDrop: (from, to) => {
      plDragActive = false;
      // Abgelegte Zeile bleibt ausgewaehlt (plSelected = alter Index -> sendPlaylist
      // rechnet per _plSel auf den neuen Platz um).
      plSelected = from;
      cont.querySelectorAll('.pl-step-row').forEach((r) => r.classList.toggle('pl-selected', r === row));
      if (from === to) return;
      plRelayoutInsertPoints(cont);   // Einfuege-Indizes der neuen Reihenfolge anpassen
      plScrollTarget = to;            // verschobene Zeile nach dem Rebuild sichtbar halten
      if (plCompactOpen === from) plCompactOpen = to;   // Kompaktmodus: aufgeklappte Zeile mitnehmen
      else plCompactOpen = -1;
      sendPlaylist(gatherPlaylistSteps());
    }
  });
}

// Auswahl-Markierung (.pl-selected) auf die Zeile plSelected setzen. Ein Klick
// ausserhalb der ausgewaehlten Zeile hebt die Auswahl auf.
function plApplySelection(cont) {
  cont.querySelectorAll('.pl-step-row').forEach((r, i) => r.classList.toggle('pl-selected', i === plSelected));
  if (!plApplySelection._wired) {
    plApplySelection._wired = true;
    document.addEventListener('pointerdown', (ev) => {
      if (plSelected < 0 || plDragActive) return;
      const sel = cont.querySelector('.pl-step-row.pl-selected');
      if (sel && sel.contains(ev.target)) return;
      plSelected = -1;
      if (sel) sel.classList.remove('pl-selected');
    }, true);
  }
}

// Einfuegestellen nach lokalem Umsortieren neu verteilen (je eine hinter jeder Zeile),
// damit das Layout bis zum Rebuild durch den Server-Broadcast identisch bleibt.
function plRelayoutInsertPoints(cont) {
  cont.querySelectorAll('.pl-insert').forEach((el) => el.remove());
  cont.querySelectorAll('.pl-step-row').forEach((row, k) => row.after(createPlaylistInsertPoint(k + 1)));
}

// Zwei Schritte tauschen (Umsortieren) und an den Server schicken.
function movePlaylistStep(from, to) {
  plSelected = from;   // verschobene Zeile bleibt ausgewaehlt (wandert per _plSel mit)
  const steps = gatherPlaylistSteps();
  if (to < 0 || to >= steps.length) return;
  const tmp = steps[from]; steps[from] = steps[to]; steps[to] = tmp;
  plScrollTarget = to;   // verschobene Zeile sichtbar halten
  plCompactFollowMove(from, to);
  sendPlaylist(steps);
}

// ---------------------------------------------------------------------------
// Spielplan-Vorlagen (config.playlistTemplates, nur Master via adminData)
// ---------------------------------------------------------------------------
// Muss zu PLAYLIST_TEMPLATE_NAME_MAX / PLAYLIST_TEMPLATE_MAX in lib/config.js passen.
const PL_TPL_NAME_MAX = 40;
const PL_TPL_MAX = 30;

function playlistTemplateNames() {
  const t = (latestAdmin && latestAdmin.playlistTemplates) || {};
  return Object.keys(t).sort((a, b) => a.localeCompare(b, 'de'));
}

// Kurze Rueckmeldung unter der Vorlagen-Leiste, verschwindet nach ein paar Sekunden.
let plTplMsgTimer = null;
function plTplMsg(text) {
  const el = $('pl-tpl-msg');
  if (!el) return;
  el.textContent = text || '';
  clearTimeout(plTplMsgTimer);
  if (text) plTplMsgTimer = setTimeout(() => { el.textContent = ''; }, 4000);
}

function setupPlaylistTemplates() {
  if (!$('pl-tpl-bar')) return;
  $('pl-tpl-select').addEventListener('change', updatePlaylistTemplateButtons);
  $('pl-tpl-load').addEventListener('click', async () => {
    const name = $('pl-tpl-select').value;
    if (!name) return;
    const cur = (latestAdmin && latestAdmin.playlist && latestAdmin.playlist.steps) || [];
    if (cur.length && !(await confirmModal(
      'Der aktuelle Spielplan (' + cur.length + ' Schritt' + (cur.length === 1 ? '' : 'e') +
      ') wird durch die Vorlage „' + name + '" ersetzt.',
      { title: 'Vorlage laden?', okText: 'Laden' }))) return;
    sendAdmin({ type: 'admin', action: 'playlistTemplateLoad', name });
    plTplMsg('Vorlage „' + name + '" geladen.');
  });
  $('pl-tpl-delete').addEventListener('click', async () => {
    const name = $('pl-tpl-select').value;
    if (!name) return;
    if (!(await confirmModal('Vorlage „' + name + '" wirklich löschen? Der aktuelle Spielplan bleibt unverändert.',
      { title: 'Vorlage löschen?', okText: 'Löschen', danger: true }))) return;
    sendAdmin({ type: 'admin', action: 'playlistTemplateDelete', name });
    plTplMsg('Vorlage „' + name + '" gelöscht.');
  });
  $('pl-tpl-save').addEventListener('click', async () => {
    const names = playlistTemplateNames();
    const raw = await plTplNameModal($('pl-tpl-select').value || '', names);
    if (raw === null) return;
    const name = raw.trim().slice(0, PL_TPL_NAME_MAX);
    if (!name) return;
    if (names.includes(name)) {
      if (!(await confirmModal('Eine Vorlage „' + name + '" gibt es schon. Mit dem aktuellen Spielplan überschreiben?',
        { title: 'Vorlage überschreiben?', okText: 'Überschreiben', danger: true }))) return;
    } else if (names.length >= PL_TPL_MAX) {
      plTplMsg('Maximal ' + PL_TPL_MAX + ' Vorlagen – bitte zuerst eine löschen.');
      return;
    }
    plTplPendingSelect = name;   // nach dem Broadcast die neue Vorlage auswaehlen
    sendAdmin({ type: 'admin', action: 'playlistTemplateSave', name });
    plTplMsg('Vorlage „' + name + '" gespeichert.');
  });
}

// Name, der nach dem naechsten Broadcast im Dropdown ausgewaehlt werden soll.
let plTplPendingSelect = null;

// Dropdown signaturbasiert neu aufbauen (Auswahl bleibt erhalten, solange vorhanden).
function renderPlaylistTemplates() {
  const sel = $('pl-tpl-select');
  if (!sel || !latestAdmin) return;
  const t = latestAdmin.playlistTemplates || {};
  const names = playlistTemplateNames();
  const sig = JSON.stringify(names.map((n) => [n, (t[n].steps || []).length]));
  if (sel._plTplSig !== sig) {
    sel._plTplSig = sig;
    const keep = plTplPendingSelect && names.includes(plTplPendingSelect) ? plTplPendingSelect : sel.value;
    sel.innerHTML = '';
    if (!names.length) {
      const o = document.createElement('option');
      o.value = ''; o.textContent = '– keine Vorlagen –';
      sel.appendChild(o);
    }
    names.forEach((n) => {
      const o = document.createElement('option');
      const cnt = (t[n].steps || []).length;
      o.value = n; o.textContent = n + ' (' + cnt + ' Schritt' + (cnt === 1 ? '' : 'e') + ')';
      sel.appendChild(o);
    });
    if (names.includes(keep)) sel.value = keep;
  }
  if (plTplPendingSelect && names.includes(plTplPendingSelect)) plTplPendingSelect = null;
  updatePlaylistTemplateButtons();
}

function updatePlaylistTemplateButtons() {
  const has = !!$('pl-tpl-select').value;
  $('pl-tpl-load').disabled = !has;
  $('pl-tpl-delete').disabled = !has;
  const steps = (latestAdmin && latestAdmin.playlist && latestAdmin.playlist.steps) || [];
  $('pl-tpl-save').disabled = steps.length === 0;   // leeren Plan nicht als Vorlage sichern
  $('pl-tpl-save').title = steps.length ? '' : 'Erst Schritte anlegen';
}

// Namensabfrage fuer „Als Vorlage speichern…" – kleines eigenes Overlay (gleicher
// Stil wie confirmModal), bestehende Namen als Vorschlagsliste. Promise<string|null>.
function plTplNameModal(initial, names) {
  let overlay = $('pl-tpl-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'pl-tpl-overlay';
    overlay.className = 'overlay hidden';
    overlay.innerHTML = '<div class="overlay-box">' +
      '<h2>Als Vorlage speichern</h2>' +
      '<p class="muted small">Name der Vorlage, z. B. „Geburtstag" oder „Firmenfeier". ' +
      'Ein vorhandener Name überschreibt diese Vorlage.</p>' +
      '<input id="pl-tpl-name" type="text" maxlength="' + PL_TPL_NAME_MAX + '" list="pl-tpl-names" autocomplete="off">' +
      '<datalist id="pl-tpl-names"></datalist>' +
      '<div class="overlay-actions">' +
      '<button id="pl-tpl-name-cancel" class="btn btn-ghost">Abbrechen</button>' +
      '<button id="pl-tpl-name-ok" class="btn btn-primary">Speichern</button>' +
      '</div></div>';
    document.body.appendChild(overlay);
  }
  const input = $('pl-tpl-name');
  const okBtn = $('pl-tpl-name-ok');
  const cancelBtn = $('pl-tpl-name-cancel');
  const dl = $('pl-tpl-names');
  dl.innerHTML = '';
  names.forEach((n) => { const o = document.createElement('option'); o.value = n; dl.appendChild(o); });
  input.value = initial || '';
  overlay.classList.remove('hidden');
  input.focus(); input.select();
  return new Promise((resolve) => {
    function cleanup(result) {
      overlay.classList.add('hidden');
      okBtn.removeEventListener('click', onOk);
      cancelBtn.removeEventListener('click', onCancel);
      overlay.removeEventListener('click', onBackdrop);
      document.removeEventListener('keydown', onKey);
      resolve(result);
    }
    function onOk() { if (input.value.trim()) cleanup(input.value); else input.focus(); }
    function onCancel() { cleanup(null); }
    function onBackdrop(e) { if (e.target === overlay) cleanup(null); }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); cleanup(null); }
      else if (e.key === 'Enter') { e.preventDefault(); onOk(); }
    }
    okBtn.addEventListener('click', onOk);
    cancelBtn.addEventListener('click', onCancel);
    overlay.addEventListener('click', onBackdrop);
    document.addEventListener('keydown', onKey);
  });
}

// Obergrenze der Schrittzahl – muss zu sanitizePlaylist() (lib/config.js) passen,
// der Server schneidet alles darueber ab.
const PL_MAX_STEPS = 100;

// ⧉-Button einer Editor-Zeile: dupliziert Schritt i (bei voller Liste deaktiviert).
function createPlaylistDupButton(i, count) {
  const btn = document.createElement('button');
  btn.className = 'btn btn-ghost small pl-dup-btn';
  btn.textContent = '⧉';
  const full = count >= PL_MAX_STEPS;
  btn.disabled = full;
  btn.title = full ? ('Spielplan voll (max. ' + PL_MAX_STEPS + ' Schritte)') : 'Schritt duplizieren';
  btn.addEventListener('click', () => duplicatePlaylistStep(i));
  return btn;
}

// Kopie von Schritt i (Spiel, Profil, Notiz) direkt dahinter einfuegen und senden.
function duplicatePlaylistStep(i) {
  const steps = gatherPlaylistSteps();
  if (!steps[i] || steps.length >= PL_MAX_STEPS) return;
  steps.splice(i + 1, 0, Object.assign({}, steps[i]));
  plScrollTarget = i + 1;   // Kopie nach dem Rebuild ins Bild holen
  sendPlaylist(steps);
}

// ---------------------------------------------------------------------------
// Spielplan-Editor: Kompaktmodus (Umschalter „Kompakt" im Panel-Kopf)
// ---------------------------------------------------------------------------
// Klasse .pl-compact an #pl-steps blendet per CSS die Dropdowns aus und die
// Textzeile (.pl-step-sum) ein; .pl-open an einer Zeile klappt nur diese auf.
// Die Einstellung merkt sich der Browser (localStorage, pro Geraet).
const PL_COMPACT_KEY = 'quizPlCompact';
let plCompactOpen = -1;   // Index der aufgeklappten Zeile (ueberlebt den Rebuild)

function setupPlaylistCompact() {
  const box = $('pl-compact');
  const cont = $('pl-steps');
  if (!box || !cont) return;
  let on = false;
  try { on = localStorage.getItem(PL_COMPACT_KEY) === '1'; } catch (e) { /* kein Storage */ }
  box.checked = on;
  cont.classList.toggle('pl-compact', on);
  box.addEventListener('change', () => {
    cont.classList.toggle('pl-compact', box.checked);
    plCompactOpen = -1;
    cont.querySelectorAll('.pl-step-row.pl-open').forEach((r) => r.classList.remove('pl-open'));
    try { localStorage.setItem(PL_COMPACT_KEY, box.checked ? '1' : '0'); } catch (e) { /* egal */ }
  });
}

// Textzeile (Emoji, Spiel, Profil) einhaengen + Klick zum Auf-/Zuklappen.
function plCompactDecorateRow(row, step, i) {
  const info = playlistStepLabel(step);
  const sum = document.createElement('span');
  sum.className = 'pl-step-sum';
  const em = document.createElement('span');
  em.className = 'pl-sum-emoji'; em.textContent = info.emoji;
  const nm = document.createElement('span');
  nm.className = 'pl-sum-name'; nm.textContent = info.name;
  const pr = document.createElement('span');
  pr.className = 'pl-sum-prof'; pr.textContent = info.profileText;
  sum.appendChild(em); sum.appendChild(nm); sum.appendChild(pr);
  if (step.note) {
    const nt = document.createElement('span');
    nt.className = 'pl-sum-note'; nt.textContent = '📝'; nt.title = 'Notiz: ' + step.note;
    sum.appendChild(nt);
  }
  row.appendChild(sum);
  if (i === plCompactOpen) row.classList.add('pl-open');
  row.addEventListener('click', (ev) => {
    const cont = row.parentNode;
    if (!cont || !cont.classList.contains('pl-compact')) return;
    if (ev.target.closest('button, select, input, .pl-drag-handle')) return;   // Bedienelemente nicht abfangen
    const open = !row.classList.contains('pl-open');
    cont.querySelectorAll('.pl-step-row.pl-open').forEach((r) => r.classList.remove('pl-open'));
    row.classList.toggle('pl-open', open);
    plCompactOpen = open ? i : -1;
  });
}

// Aufgeklappte Zeile beim Umsortieren/Loeschen mitfuehren.
function plCompactFollowMove(from, to) {
  if (plCompactOpen === from) plCompactOpen = to;
  else if (plCompactOpen === to) plCompactOpen = from;
}
function plCompactFollowDelete(i) {
  if (plCompactOpen === i) plCompactOpen = -1;
  else if (plCompactOpen > i) plCompactOpen--;
}

// Nach einem Bild-Upload/-Löschen (handleAdminResult, uploadBg/deleteBg): die Kacheln
// in den offenen Bildwahl-Editoren auffrischen (neue Datei ggf. direkt auswählen).
function onBildwahlListChanged(name) {
  const fc = $('config-fields');
  if (!fc) return;
  // Mehrere möglich (Detektivquiz: je Fall eins) – nur der hochladende übernimmt die Datei.
  fc.querySelectorAll('.bildwahl-editor').forEach((editor) => bildwahlApplyNewFile(editor, name));
}

// Wert-Anzeige neben jedem Schieberegler (type 'range') aktualisieren.
function refreshRangeLabels() {
  const fc = $('config-fields');
  if (!fc) return;
  fc.querySelectorAll('.sv[data-range-for]').forEach((sv) => {
    const inp = $('cfg-' + sv.dataset.rangeFor);
    if (inp) sv.textContent = inp.value + (sv.dataset.unit ? ' ' + sv.dataset.unit : '');
  });
}

// Live-Vorschau des gerade bearbeiteten Profils (nur Spiele mit GAMES.<id>.preview).
function updateConfigPreview() {
  const g = GAMES[configGame];
  const box = $('config-preview');
  if (!g || !g.preview || !box) return;
  g.preview(box, Object.assign({}, g.defaults, gatherConfigFields()));
}
