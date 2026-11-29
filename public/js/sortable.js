'use strict';
// ---------------------------------------------------------------------------
// Drag & Drop-Umsortieren fuer senkrechte Listen (gemeinsamer Baustein fuer
// Spielplan, Spiele-Kacheln, Musik-Playlist und die Konfig-Editoren).
//
// startDragSort(e, opts) wird im pointerdown eines Griffs (⠿) aufgerufen:
//   opts.item          – das gezogene Listenelement
//   opts.list          – der Container der Elemente
//   opts.itemSelector  – CSS-Selektor der sortierbaren Elemente (direkte Kinder)
//   opts.companions(it)– optional: Knoten, die direkt hinter `it` mitwandern
//                        (Spielplan: die Einfuegestelle hinter jeder Zeile)
//   opts.onStart()     – optional, beim Greifen (z. B. Rebuild sperren)
//   opts.onDrop(from,to) – nach dem Einrasten; from/to = Index unter den Elementen
//
// Verhalten: Element haengt am Zeiger (bleibt innerhalb der Liste), Nachbarn
// gleiten per FLIP-Animation zur Seite, beim Loslassen rastet es ein; der dem
// Loslassen folgende click wird geschluckt. Am Rand scrollt die Liste (wenn sie
// selbst scrollt) bzw. das Fenster automatisch. Das Layout der Liste aendert sich
// beim Greifen nicht (keine Groessenaenderung, keine Scrollbalken).
// ---------------------------------------------------------------------------

const DS_SHIFT_MS = 160;    // Nachbarn gleiten zur Seite
const DS_SETTLE_MS = 170;   // gezogenes Element rastet nach dem Loslassen ein
const DS_EDGE = 40;         // px-Randzone fuer Auto-Scroll
const DS_MAX_SPEED = 900;   // px/s bei voller Randnaehe

let dragSortActive = false;   // true waehrend gezogen wird (oder noch einrastet)

// Kleine Animation per Web Animations API; bei „Bewegung reduzieren" sofort fertig.
// Meldet `done` genau einmal – mit Zeitgrenze, falls ein verdeckter Tab sie anhaelt.
function dsAnimate(el, frames, ms, done) {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !el.animate) { if (done) done(); return; }
  const anim = el.animate(frames, { duration: ms, easing: 'cubic-bezier(.2,.8,.3,1)' });
  if (!done) return;
  let called = false;
  const once = () => { if (!called) { called = true; done(); } };
  anim.onfinish = once; anim.oncancel = once;
  setTimeout(() => { if (!called) { anim.cancel(); once(); } }, ms + 150);
}

// Nach dem Loslassen feuert der Browser noch einen click (z. B. auf die Zeile, die
// sonst auf-/zuklappt) – genau diesen einen schlucken.
function dsSwallowNextClick() {
  const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); off(); };
  const off = () => { window.removeEventListener('click', eat, true); clearTimeout(timer); };
  window.addEventListener('click', eat, true);
  const timer = setTimeout(off, 400);
}

// Zieh-Griff ⠿ erzeugen; `onDown(e)` startet typischerweise startDragSort.
function dragHandle(onDown, extraClass) {
  const h = document.createElement('span');
  h.className = 'ds-handle' + (extraClass ? ' ' + extraClass : '');
  h.textContent = '⠿';
  h.title = 'Ziehen zum Umsortieren';
  h.addEventListener('pointerdown', onDown);
  return h;
}

function startDragSort(e, opts) {
  if (e.button !== undefined && e.button !== 0) return;   // nur Hauptknopf / Finger
  if (dragSortActive) return;                              // voriges Ablegen rastet noch ein
  const { item, list, itemSelector } = opts;
  const companions = opts.companions || (() => []);
  e.preventDefault();
  dragSortActive = true;
  if (opts.onStart) opts.onStart();

  const items = () => Array.from(list.children).filter((el) => el.matches(itemSelector));
  const from = items().indexOf(item);
  const handle = e.currentTarget;
  try { handle.setPointerCapture(e.pointerId); } catch (err) {}
  const savedTitle = handle.title;
  handle.title = '';   // kein Tooltip waehrend des Ziehens

  // Bezugssystem: offsetTop relativ zur Liste (Liste wird dafuer kurz positioniert).
  const restorePos = getComputedStyle(list).position === 'static';
  if (restorePos) list.style.position = 'relative';
  const scrollsSelf = /(auto|scroll)/.test(getComputedStyle(list).overflowY) && list.scrollHeight > list.clientHeight;
  const grabOffset = e.clientY - item.getBoundingClientRect().top;
  // Inhaltsbereich, in dem das Element bleiben darf (sonst waechst der Scrollbereich).
  const contentH = list.scrollHeight;
  item.classList.add('ds-dragging');
  list.classList.add('ds-sorting');
  let lastY = e.clientY;
  let raf = 0;
  let lastT = 0;

  const pointerInList = () => lastY - list.getBoundingClientRect().top - list.clientTop + list.scrollTop;

  function follow() {
    const top = Math.max(0, Math.min(contentH - item.offsetHeight, pointerInList() - grabOffset));
    item.style.transform = 'translateY(' + (top - item.offsetTop) + 'px)';
  }

  // Einsortieren nach der Mitte des gezogenen Elements; Trefferpruefung ueber
  // Layout-Positionen (offsetTop), damit laufende Animationen nicht stoeren.
  function reorder() {
    const all = items();
    const others = all.filter((r) => r !== item);
    // Ungeklemmte Position fuer die Trefferpruefung: die Anzeige bleibt zwar in der
    // Liste, aber sonst erreicht die Mitte nie ganz die erste/letzte Zeile (Platz 1
    // waere nicht erreichbar).
    const y = pointerInList() - grabOffset + item.offsetHeight / 2;
    let before = null;
    for (const r of others) {
      if (y < r.offsetTop + r.offsetHeight / 2) { before = r; break; }
    }
    if ((before ? others.indexOf(before) : others.length) !== all.indexOf(item)) {
      const oldTop = new Map(others.map((r) => [r, r.offsetTop]));
      const moving = [item].concat(companions(item));
      // Ohne Nachfolger: hinter das letzte Element (samt dessen Begleitern) haengen,
      // damit nachfolgende Nicht-Elemente (z. B. ein Hinweis) unten bleiben.
      let anchor = before;
      if (!anchor) {
        const last = others[others.length - 1];
        const lastTail = [last].concat(companions(last));
        anchor = lastTail[lastTail.length - 1].nextSibling;
      }
      moving.forEach((n) => list.insertBefore(n, anchor));
      others.forEach((r) => {
        const d = oldTop.get(r) - r.offsetTop;
        if (d) dsAnimate(r, [{ transform: 'translateY(' + d + 'px)' }, { transform: 'none' }], DS_SHIFT_MS);
      });
    }
    follow();
  }

  // Auto-Scroll am Rand: die Liste selbst, sonst das Fenster.
  function scrollTick(now) {
    raf = 0;
    if (!dragSortActive) return;
    const dt = lastT ? Math.min(0.25, (now - lastT) / 1000) : 1 / 60;
    lastT = now;
    const b = scrollsSelf ? list.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    let f = 0;
    if (lastY < b.top + DS_EDGE) f = -Math.min(1, (b.top + DS_EDGE - lastY) / DS_EDGE);
    else if (lastY > b.bottom - DS_EDGE) f = Math.min(1, (lastY - (b.bottom - DS_EDGE)) / DS_EDGE);
    if (!f) { lastT = 0; return; }
    const dy = Math.sign(f) * Math.max(1, Math.round(Math.abs(f) * DS_MAX_SPEED * dt));
    if (scrollsSelf) {
      const before = list.scrollTop;
      list.scrollTop += dy;
      if (list.scrollTop !== before) reorder();
    } else {
      const before = window.scrollY;
      window.scrollBy(0, dy);
      if (window.scrollY !== before) reorder();
    }
    raf = requestAnimationFrame(scrollTick);
  }

  function onMove(ev) {
    ev.preventDefault();
    lastY = ev.clientY;
    reorder();
    if (!raf) raf = requestAnimationFrame(scrollTick);
  }

  function onUp() {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onUp);
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    dsSwallowNextClick();
    const fromT = item.style.transform || 'none';
    item.style.transform = '';
    item.classList.remove('ds-dragging');
    item.classList.add('ds-settling');
    dsAnimate(item, [{ transform: fromT }, { transform: 'none' }], DS_SETTLE_MS, () => {
      item.classList.remove('ds-settling');
      list.classList.remove('ds-sorting');
      if (restorePos) list.style.position = '';
      handle.title = savedTitle;
      dragSortActive = false;
      if (opts.onDrop) opts.onDrop(from, items().indexOf(item));
    });
  }

  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onUp);
  follow();
}

// Hilfsfunktion fuer Daten-Arrays: Element von `from` nach `to` verschieben.
function dsMove(arr, from, to) {
  if (from === to || from < 0 || to < 0) return arr;
  const [x] = arr.splice(from, 1);
  arr.splice(to, 0, x);
  return arr;
}
