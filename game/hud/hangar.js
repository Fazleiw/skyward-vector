// The hangar: the pre-flight screen that picks the mode, the airframe and the field. A DOM overlay
// over the 3D view, where the selected aircraft turns on its stand. Fields whose main runway is
// shorter than the airframe needs are shown but cannot be picked.
import { FLEET, FLEET_ORDER, MODES, UNITS } from '../core/config.js';
import { AIRFIELDS } from '../core/world.js';

export function createHangar(root, { onChange, onStart }) {
  const state = { aircraft: FLEET_ORDER.indexOf('rajawali'), field: AIRFIELDS.findIndex((f) => f.id === 'jakarta'), mode: 0 };
  root.innerHTML = '';

  const title = document.createElement('div');
  title.className = 'hg-title';
  title.innerHTML = '<b>SKYWARD VECTOR</b><span>hangar · choose a mode, an airframe and a field</span>';
  const modes = document.createElement('div');
  modes.className = 'hg-modes';
  const cards = document.createElement('div');
  cards.className = 'hg-cards';
  const fields = document.createElement('div');
  fields.className = 'hg-fields';
  const go = document.createElement('div');
  go.className = 'hg-go';
  root.append(title, modes, cards, fields, go);

  const spec = () => FLEET[FLEET_ORDER[state.aircraft]];
  const fieldOk = (f) => f.runways[0].length >= spec().flight.minRunway;

  function render() {
    modes.innerHTML = '';
    MODES.forEach((m, i) => {
      const b = document.createElement('button');
      b.className = `hg-mode${i === state.mode ? ' on' : ''}`;
      b.innerHTML = `<b>${m.name}</b><span>${m.blurb}</span>`;
      b.onclick = () => {
        state.mode = i;
        render();
        onChange(FLEET_ORDER[state.aircraft], AIRFIELDS[state.field].id, MODES[state.mode].id);
      };
      modes.append(b);
    });
    cards.innerHTML = '';
    FLEET_ORDER.forEach((id, i) => {
      const s = FLEET[id];
      const f = s.flight;
      const card = document.createElement('button');
      card.className = `hg-card${i === state.aircraft ? ' on' : ''}`;
      card.innerHTML = `<b>${s.name}</b><i>${s.role}</i>
        <span>Vr ${Math.round(f.rotateSpeed * UNITS.KT)} kt · Vapp ${Math.round(f.approachSpeed * UNITS.KT)} kt</span>
        <span>${f.engine.count} × ${f.engine.kind} · ${Math.round((f.massEmpty + f.fuelMass) / 100) / 10} t</span>
        <span>needs ${f.minRunway.toLocaleString('en-US')} m of runway</span>`;
      card.onclick = () => select(i, state.field);
      cards.append(card);
    });
    fields.innerHTML = '';
    AIRFIELDS.forEach((f, i) => {
      const ok = fieldOk(f);
      const row = document.createElement('button');
      row.className = `hg-field${i === state.field ? ' on' : ''}${ok ? '' : ' off'}`;
      row.innerHTML = `<b>${f.name}</b><span>${f.region} · RWY ${f.runways[0].numbers[0]} · ${f.runways[0].length.toLocaleString('en-US')} m</span>`;
      row.onclick = () => ok && select(state.aircraft, i);
      fields.append(row);
    });
    go.textContent = `ENTER · ${MODES[state.mode].name.toUpperCase()} IN THE ${spec().name.toUpperCase()} FROM ${AIRFIELDS[state.field].name.toUpperCase()}   ·   TAB MODE   ←/→ AIRCRAFT   ↑/↓ FIELD`;
  }

  function select(aircraft, field) {
    state.aircraft = (aircraft + FLEET_ORDER.length) % FLEET_ORDER.length;
    // Keep the field if it is long enough, otherwise move to the first one that is.
    if (!fieldOk(AIRFIELDS[field])) field = AIRFIELDS.findIndex(fieldOk);
    state.field = (field + AIRFIELDS.length) % AIRFIELDS.length;
    render();
    onChange(FLEET_ORDER[state.aircraft], AIRFIELDS[state.field].id, MODES[state.mode].id);
  }

  go.onclick = () => onStart();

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
      if (a === 'mode') {
        state.mode = (state.mode + 1) % MODES.length;
        render();
        onChange(FLEET_ORDER[state.aircraft], AIRFIELDS[state.field].id, MODES[state.mode].id);
      } else if (a === 'left') select(state.aircraft - 1, state.field);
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
