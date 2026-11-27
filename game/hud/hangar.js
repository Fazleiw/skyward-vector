// The hangar: the pre-flight screen that picks the mode, the airframe and the field. A DOM overlay
// over the 3D view, where the selected aircraft turns on its stand. The fleet is shown in two
// labelled groups, the civil travel aircraft and the fighter, and every pick is routed through
// core/roles.js: choosing a card keeps the airframe and moves the mode to one it flies, choosing a
// mode keeps the mode and moves to an airframe that flies it, so the fighter is only ever offered
// the range and the airliners never are. Fields shorter than the airframe needs cannot be picked.
// The Capung hop is the first mode and has its own banner and key (T) so a new player finds it.
import { FLEET, FLEET_ORDER, MODES, UNITS } from '../core/config.js';
import { modeAllows, route } from '../core/roles.js';
import { AIRFIELDS } from '../core/world.js';

export function createHangar(root, { onChange, onStart }) {
  const state = { aircraft: FLEET_ORDER.indexOf('rajawali'), field: AIRFIELDS.findIndex((f) => f.id === 'jakarta'), mode: 0 };
  root.innerHTML = '';

  const title = document.createElement('div');
  title.className = 'hg-title';
  title.innerHTML = '<b>SKYWARD VECTOR</b><span>hangar · choose a mode, an airframe and a field</span>';
  const banner = document.createElement('button');
  banner.className = 'hg-banner';
  banner.innerHTML = '<b>NEW · CAPUNG HOP</b><span>a one-minute short-field challenge in the ultralight · press T</span>';
  const modes = document.createElement('div');
  modes.className = 'hg-modes';
  const cards = document.createElement('div');
  cards.className = 'hg-cards';
  const fields = document.createElement('div');
  fields.className = 'hg-fields';
  const go = document.createElement('div');
  go.className = 'hg-go';
  root.append(title, banner, modes, cards, fields, go);

  const spec = () => FLEET[FLEET_ORDER[state.aircraft]];
  const fieldOk = (f) => f.runways[0].length >= spec().flight.minRunway;
  const emit = () => onChange(FLEET_ORDER[state.aircraft], AIRFIELDS[state.field].id, MODES[state.mode].id);

  function render() {
    modes.innerHTML = '';
    MODES.forEach((m, i) => {
      const b = document.createElement('button');
      const fits = modeAllows(m, spec());
      b.className = `hg-mode${i === state.mode ? ' on' : ''}${fits ? '' : ' other'}`;
      const who = m.fleet === 'fighter' ? 'fighter only' : m.fleet === 'civil' ? 'civil fleet' : m.fleet === 'any' ? 'any airframe' : 'SV-1 Capung';
      b.innerHTML = `<b>${m.name}</b><span>${m.blurb}</span><em>${who}</em>`;
      b.onclick = () => pickMode(i);
      modes.append(b);
    });
    cards.innerHTML = '';
    for (const category of ['civil', 'fighter']) {
      const group = document.createElement('div');
      group.className = `hg-group hg-${category}`;
      const label = document.createElement('div');
      label.className = 'hg-group-label';
      label.textContent = category === 'civil' ? 'CIVIL · TRAVEL FLEET' : 'FIGHTER · TRAINING RANGE';
      const row = document.createElement('div');
      row.className = 'hg-row';
      group.append(label, row);
      FLEET_ORDER.forEach((id, i) => {
        const s = FLEET[id];
        if (s.category !== category) return;
        const f = s.flight;
        const card = document.createElement('button');
        card.className = `hg-card${i === state.aircraft ? ' on' : ''}`;
        card.innerHTML = `<b>${s.name}</b><i>${s.role}</i>
          <span>Vr ${Math.round(f.rotateSpeed * UNITS.KT)} kt · Vapp ${Math.round(f.approachSpeed * UNITS.KT)} kt</span>
          <span>${f.engine.count} × ${f.engine.kind} · ${Math.round((f.massEmpty + f.fuelMass) / 100) / 10} t</span>
          <span>needs ${f.minRunway.toLocaleString('en-US')} m of runway</span>`;
        card.onclick = () => select(i, state.field);
        row.append(card);
      });
      cards.append(group);
    }
    fields.innerHTML = '';
    AIRFIELDS.forEach((f, i) => {
      const ok = fieldOk(f);
      const row = document.createElement('button');
      row.className = `hg-field${i === state.field ? ' on' : ''}${ok ? '' : ' off'}`;
      row.innerHTML = `<b>${f.name}</b><span>${f.region} · RWY ${f.runways[0].numbers[0]} · ${f.runways[0].length.toLocaleString('en-US')} m</span>`;
      row.onclick = () => ok && select(state.aircraft, i);
      fields.append(row);
    });
    go.textContent = `ENTER · ${MODES[state.mode].name.toUpperCase()} IN THE ${spec().name.toUpperCase()} FROM ${AIRFIELDS[state.field].name.toUpperCase()}   ·   TAB MODE   ←/→ AIRCRAFT   ↑/↓ FIELD   T HOP`;
  }

  function settleField(field) {
    if (!fieldOk(AIRFIELDS[field])) field = AIRFIELDS.findIndex(fieldOk);
    state.field = (field + AIRFIELDS.length) % AIRFIELDS.length;
  }

  // A card: keep the airframe, move the mode if this airframe does not fly it.
  function select(aircraft, field) {
    state.aircraft = (aircraft + FLEET_ORDER.length) % FLEET_ORDER.length;
    const r = route(FLEET_ORDER[state.aircraft], MODES[state.mode].id, 'aircraft');
    state.mode = MODES.findIndex((m) => m.id === r.mode);
    settleField(field);
    render();
    emit();
  }

  // A mode: keep the mode, move the airframe if this one does not fly it.
  function pickMode(i) {
    state.mode = (i + MODES.length) % MODES.length;
    const r = route(FLEET_ORDER[state.aircraft], MODES[state.mode].id, 'mode');
    state.aircraft = FLEET_ORDER.indexOf(r.aircraft);
    settleField(state.field);
    render();
    emit();
  }

  go.onclick = () => onStart();
  banner.onclick = () => {
    pickMode(MODES.findIndex((m) => m.id === 'hop'));
    onStart();
  };

  render();
  return {
    state,
    show(v) {
      root.style.display = v ? 'block' : 'none';
    },
    set(aircraftId, fieldId, modeId = MODES[state.mode].id) {
      state.aircraft = FLEET_ORDER.indexOf(aircraftId);
      state.field = AIRFIELDS.findIndex((f) => f.id === fieldId);
      state.mode = Math.max(0, MODES.findIndex((m) => m.id === modeId));
      render();
    },
    action(a) {
      if (a === 'mode') pickMode(state.mode + 1);
      else if (a === 'left') select(state.aircraft - 1, state.field);
      else if (a === 'right') select(state.aircraft + 1, state.field);
      else if (a === 'up' || a === 'down') {
        let i = state.field;
        for (let k = 0; k < AIRFIELDS.length; k++) {
          i = (i + (a === 'up' ? -1 : 1) + AIRFIELDS.length) % AIRFIELDS.length;
          if (fieldOk(AIRFIELDS[i])) break;
        }
        select(state.aircraft, i);
      } else if (a === 'confirm') onStart();
    },
  };
}
