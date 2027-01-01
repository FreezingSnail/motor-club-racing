// One pointer per thumb, with independent releases even on the same pedal.
export function readTouches(held) {
  const input = { steer:0, throttle:0, brake:0, handbrake:false, boost:false };
  for (const {action, steer, powered} of held.values()) {
    if (action === 'left' || action === 'right') input.steer = steer;
    else if (action === 'brake' || action === 'throttle') input[action] = 1;
    else input[action] = true;
    if (powered) input.throttle = 1;
  }
  return input;
}

// Move the neutral point only past full lock, so a thumb that overshoots
// can unwind immediately. The driving model supplies the analog dead zone.
function moveSteering(pointer, x) {
  if (pointer.buttons) {
    const next = x < pointer.center - 4 ? 'left' : x > pointer.center + 4 ? 'right' : pointer.action;
    if (pointer.action !== next) startTurn(pointer, next);
  } else {
    pointer.origin = Math.max(x - pointer.travel, Math.min(x + pointer.leftTravel, pointer.origin));
    const range = x < pointer.origin ? pointer.leftTravel : pointer.travel;
    pointer.steer = Math.max(-1, Math.min(1, (x - pointer.origin) / range));
  }
}

function startTurn(pointer, action) {
  pointer.action = action;
  pointer.started = performance.now();
  pointer.steer = action === 'left' ? -.28 : .28;
}

// Crossing a seam takes a deliberate move. Preserve gas up into a slide
// and across to boost, but never carry it into the service brake.
function movePedal(pointer, x, y, canBoost) {
  const upper = pointer.action === 'boost' || pointer.action === 'handbrake';
  const left = pointer.action === 'brake' || pointer.action === 'boost';
  const above = y < pointer.row + (upper ? 5 : -5);
  const inside = x < pointer.column + (left ? 5 : -5);
  pointer.action = above ? (inside && canBoost ? 'boost' : 'handbrake')
    : inside ? 'brake' : 'throttle';
  pointer.powered = pointer.action === 'throttle' || (above && pointer.powered);
}

export function bindDriveControls(controls, viewer, toggle) {
  const doc = controls.ownerDocument;
  const host = doc.defaultView;
  const buttons = controls.querySelectorAll('button');
  const steering = controls.querySelector('.touch-steer');
  const pedals = controls.querySelector('.touch-pedals');
  const gas = controls.querySelector('[data-drive=throttle]');
  const brake = controls.querySelector('[data-drive=brake]');
  const hand = controls.querySelector('[data-drive=handbrake]');
  const held = new Map();
  function publish(timeStamp) {
    const input = readTouches(held);
    steering.style.setProperty('--lock', input.steer);
    for (const button of buttons) {
      const action = button.dataset.drive;
      const active = action === 'left' ? input.steer < 0
        : action === 'right' ? input.steer > 0 : !!input[action];
      button.setAttribute('aria-pressed', String(active));
    }
    viewer.setTouchInput(input, timeStamp);
  }
  function clear() {
    held.clear();
    publish();
  }
  function release(id, timeStamp) {
    if (held.delete(id)) publish(timeStamp);
  }
  function advance(now = performance.now()) {
    let changed = false;
    for (const pointer of held.values()) {
      if (!pointer.buttons || Math.abs(pointer.steer) === 1) continue;
      const strength = Math.min(1, .28 + .72 * (now - pointer.started) / 230);
      pointer.steer = pointer.action === 'left' ? -strength : strength;
      changed = true;
    }
    if (changed) publish(now);
  }

  for (const button of buttons) {
    const action = button.dataset.drive;
    const steer = action === 'left' ? -1 : action === 'right' ? 1 : 0;
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      viewer.canvas.focus({preventScroll:true});
      const pointer = {action, steer:0};
      if (steer) {
        const {width, left} = steering.getBoundingClientRect();
        pointer.origin = event.clientX;
        pointer.travel = Math.min(68, width * .33);
        // Reserve a fingertip margin before the screen edge on short left drags.
        pointer.leftTravel = Math.min(pointer.travel, Math.max(8, pointer.origin - 10));
        pointer.center = left + width / 2;
        pointer.buttons = toggle.checked;
        if (pointer.buttons) startTurn(pointer, action);
      } else {
        const rect = gas.getBoundingClientRect();
        pointer.row = (rect.top + hand.getBoundingClientRect().bottom) / 2;
        pointer.column = (rect.left + brake.getBoundingClientRect().right) / 2;
        pointer.powered = action === 'throttle';
      }
      held.set(event.pointerId, pointer);
      publish(event.timeStamp);
    });
    button.addEventListener('keydown', event => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      event.preventDefault();
      if (!event.repeat) {
        held.set(button, {action, steer});
        publish(event.timeStamp);
      }
    });
    button.addEventListener('keyup', event => {
      if (event.key === ' ' || event.key === 'Enter') release(button, event.timeStamp);
    });
    button.addEventListener('blur', () => release(button));
  }
  steering.addEventListener('pointermove', event => {
    const pointer = held.get(event.pointerId);
    if (!pointer) return;
    const previous = pointer.steer;
    moveSteering(pointer, event.clientX);
    if (previous !== pointer.steer) publish(event.timeStamp);
  });
  pedals.addEventListener('pointermove', event => {
    const pointer = held.get(event.pointerId);
    if (!pointer) return;
    const previous = pointer.action;
    movePedal(pointer, event.clientX, event.clientY, viewer.canBoost);
    if (previous !== pointer.action) publish(event.timeStamp);
  });
  controls.addEventListener('contextmenu', event => event.preventDefault());
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    host.addEventListener(type, event => release(event.pointerId, type === 'pointerup' ? event.timeStamp : undefined), true);
  }
  host.addEventListener('blur', clear);
  host.addEventListener('pagehide', clear);
  host.addEventListener('orientationchange', clear);
  doc.addEventListener('visibilitychange', clear);
  return {clear, advance};
}

export function mountRaceTouch({viewer, root, hooks = {}}) {
  const override = new URLSearchParams(location.search).get('touch');
  if (override === '0' || (override !== '1' && !matchMedia('(pointer: coarse), (any-pointer: coarse) and (max-width: 1024px)').matches)) return false;

  document.body.classList.add('race-touch');
  root.insertAdjacentHTML('beforeend', `
    <button type="button" class="touch-menu-toggle" aria-haspopup="dialog" aria-controls="touch-menu" aria-label="Pause and race settings">
      <i aria-hidden="true"></i>Pause
    </button>
    <dialog id="touch-menu" aria-label="Race paused">
      <div class="touch-menu-head">
        <button type="button" class="touch-done" autofocus>Resume</button>
      </div>
      <div id="mobile-display-actions"></div>
      <div class="touch-guide">
        <label><input type="checkbox"> Use steering buttons instead of dragging</label>
        <p>Start near the pad center. Drag to turn, lift to straighten.</p>
        <p>Slide Gas to Brake to slow down. Slide Gas up to pull the handbrake with power, then back down to release it. Slide across to Boost when available.</p>
      </div>
    </dialog>
    <div class="touch-controls" role="group" aria-label="Driving controls">
      <div class="touch-steer">
        <button data-drive="left" aria-label="Steer left"></button>
        <button data-drive="right" aria-label="Steer right"></button>
        <span aria-hidden="true">Drag to steer</span>
        <i aria-hidden="true"></i>
      </div>
      <div class="touch-pedals">
        <button data-drive="boost" aria-label="Drift boost">Boost</button>
        <button data-drive="handbrake">Handbrake</button>
        <button data-drive="brake">Brake<small>Reverse</small></button>
        <button data-drive="throttle">Gas<small>↑ Slide</small></button>
      </div>
    </div>`);

  const controls = root.querySelector('.touch-controls');
  const boost = controls.querySelector('[data-drive=boost]');
  const guide = root.querySelector('.touch-guide');
  const toggle = guide.querySelector('input');
  const preference = 'motor-club-steering-buttons';
  try { toggle.checked = localStorage.getItem(preference) === '1'; } catch { /* private browsing */ }
  const {clear, advance} = bindDriveControls(controls, viewer, toggle);
  const dragHint = guide.querySelector('p');
  const dragText = dragHint.textContent;
  function showStyle() {
    controls.querySelector('.touch-steer').classList.toggle('steer-buttons', toggle.checked);
    controls.querySelector('.touch-steer span').textContent = toggle.checked ? 'Hold to turn' : 'Drag to steer';
    dragHint.textContent = toggle.checked ? 'Hold an arrow to turn tighter. Lift to straighten.' : dragText;
  }
  showStyle();
  toggle.onchange = () => {
    clear();
    showStyle();
    try { localStorage.setItem(preference, toggle.checked ? '1' : '0'); } catch { /* session only */ }
  };

  const cue = root.querySelector('.event-cue');
  const status = document.createElement('div');
  status.className = 'touch-position';
  cue.after(status);
  function render(snapshot) {
    const {phase, go, total, place, lap, laps, mode, score, multiplier, combo, inZone, aiPractice} = snapshot;
    if (boost.hidden === viewer.canBoost) boost.hidden = !viewer.canBoost;
    const finished = phase === 'finished';
    if (controls.hidden !== finished) {
      controls.hidden = finished;
      if (finished) clear();
    }
    advance();
    const driving = phase === 'running' && !go;
    if (status.hidden === driving) status.hidden = !driving;
    if (!driving) return;
    const progress = mode === 'drift'
      ? score + ' pts · ×' + multiplier + (combo ? ' · ' + combo + ' link' : '') + (inZone ? '\nDouble zone ×2' : '')
      : (total > 1 ? 'P' + place + '/' + total + ' · ' : '') + 'Lap ' + lap + '/' + laps;
    const label = (snapshot.missedGate ? 'Missed gate\n' : aiPractice ? 'AI practice\n' : '') + progress;
    if (status.textContent !== label) status.textContent = label;
  }

  // Reuse the live selectors and listeners, including the hidden track buttons.
  const menu = root.querySelector('#touch-menu');
  const header = document.querySelector('.race-header');
  menu.querySelector('.touch-menu-head').append(header);
  menu.append(root.querySelector('.drive-actions'), root.querySelector('.race-panel'), guide);
  function notifyClosed() {
    if (hooks.close) {
      hooks.close();
      return;
    }
    viewer.setTouchMenuOpen(false);
    if (!document.querySelector('#garage').open) viewer.canvas.focus({preventScroll:true});
  }
  function openMenu() {
    if (menu.open) return;
    clear();
    if (hooks.open) hooks.open();
    else viewer.setTouchMenuOpen(true);
    menu.showModal();
  }
  function closeMenu() {
    if (!menu.open) return;
    menu.close();
    notifyClosed();
  }
  root.querySelector('.touch-menu-toggle').onclick = openMenu;
  menu.querySelector('.touch-done').onclick = closeMenu;
  menu.addEventListener('click', event => {
    // Close before Garage calls showModal, so focus never returns to a hidden dialog.
    if (event.target.closest('#open-garage, #cycle-camera, .drive-ai, .drive-reset:not([aria-pressed])')) closeMenu();
  }, true);
  menu.addEventListener('close', () => {
    // Queued native close events can arrive after a rapid close + reopen.
    if (menu.open) return;
    notifyClosed();
  });
  return {render, clear, openMenu, closeMenu, isOpen: () => menu.open, menu};
}
