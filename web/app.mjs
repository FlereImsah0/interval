import { clockText as formatTime, preview, nextInterval, drawPlan } from './display.mjs';
import { Workout, durationParts, limitIntervalSeconds, roundOverageSeconds, secondsFromDuration, warningAt } from './timer.mjs';
import { VoicePlayer, voiceCue, countdownCue, countdownDigit, sportCommands } from './voice.mjs';

const byId = (id) => document.getElementById(id);
const setup = byId('setup');
const preferences = byId('preferences');
const settings = byId('settings');
const workout = byId('workout');
const pause = byId('pause');
const stop = byId('stop');
const favoritePicker = byId('favorite-picker');
const favoriteList = byId('favorite-list');
const favoriteToggle = byId('favorite-toggle');
const settingsButton = byId('settings-button');
const backButton = byId('back-button');
const homeButton = byId('home-button');
const bottomNav = backButton.closest('nav');
const endFromSetup = byId('end-from-setup');
const secondaryScreens = ['welcome', 'terms', 'privacy'];
const screens = { setup, settings, workout, ...Object.fromEntries(secondaryScreens.map((name) => [name, byId(name)])) };
const headings = { setup: byId('setup-title'), settings: byId('settings-title'), workout: byId('phase'),
  ...Object.fromEntries(secondaryScreens.map((name) => [name, byId(name + '-title')])) };
const welcomeKey = 'interval-timer-welcome-seen';
const themeQuery = matchMedia('(prefers-color-scheme: dark)');
const touchPatterns = { action: 8, navigation: 14, confirmation: [9, 24, 12] };
const android = window.IntervalAndroid;
const androidMessage = (action, details = {}) => android?.postMessage(JSON.stringify({ action, ...details }));
const tones = new Set();
const intervalKinds = ['active', 'rest'];
const durationUnits = ['Hours', 'Minutes', 'Seconds'];
const durationNames = intervalKinds.flatMap((kind) => durationUnits.map((unit) => kind + unit));
const workoutNames = [...durationNames, 'rounds', 'unlimited', 'mode'];
const storageKey = 'interval-timer-v1';
const cues = {
  ready: { frequency: 300, seconds: 0.25, vibration: 95 },
  active: { frequency: 294, seconds: 0.56, vibration: [130, 75, 130, 75, 130] },
  rest: { frequency: 196, seconds: 0.73, vibration: 850 },
  complete: { frequency: 220, seconds: 0.9, vibration: 950 },
  warning: { frequency: 260, seconds: 0.18, vibration: 95 },
};
const canVibrate = Boolean(android) || typeof navigator.vibrate === 'function';
const audioType = window.AudioContext ?? window.webkitAudioContext;
const canWake = Boolean(android) || 'wakeLock' in navigator;
let favorites = [];
let selectedFavorite = null;
let session = null;
let tick = null;
let lastPhase = null;
let lastElapsed = -1;
let audio = null;
let wake = null;
let wakePending = false;
let screen = null;
let screenDepth = 0;
let returning = false;
let setupScroll = 0;
let sessionMode = 'general';
let activeTouch = null;
let savedPreferences;
const savedCueOptions = { warning: '0', warningSeconds: '10', pattern: 'activity', touch: true, finish: true };
let nativeId = null;
let ignoredNativeId = null;
let nativeStarting = false;
let nativeAwake = false;

function values(form, names) {
  return Object.fromEntries(names.map((name) => {
    const field = form.elements.namedItem(name);
    return [name, field.type === 'checkbox' ? field.checked : field.value];
  }));
}

function apply(form, entries) {
  for (const [name, value] of Object.entries(entries ?? {})) {
    const field = form.elements.namedItem(name);
    if (!field) continue;
    if (field.type === 'checkbox') field.checked = Boolean(value);
    else field.value = String(value);
  }
}

const preferenceNames = [...new Set([...preferences.elements].map((field) => field.name).filter(Boolean))];
const pref = (name) => preferences.elements.namedItem(name);
const field = (name) => setup.elements.namedItem(name);
const audioMode = () => pref('audioMode').value === 'voice' ? 'voice' : 'sound';
const audioVolume = () => Number(pref('volume').value) / 100;
const voiceLanguage = () => pref('voiceLanguage').value === 'hr' ? 'hr' : 'en';
pref('voiceLanguage').value = /^hr\b/i.test(navigator.language) ? 'hr' : 'en';
const voicePlayer = new VoicePlayer(() => audio, audioVolume, voiceLanguage);
const cueLabels = {
  hr: { go: 'Kreni', stop: 'Stani', run: 'Trči', hold: 'Zadrži', rest: 'Odmori se', walk: 'Hodaj', relax: 'Opusti se',
    swim: 'Plivaj', pose: 'Uđi u asanu', release: 'Polako otpusti i odmori' },
  en: { go: 'Go', stop: 'Stop', run: 'Run', hold: 'Hold', rest: 'Rest', walk: 'Walk', relax: 'Relax',
    swim: 'Swim', pose: 'Move into the pose', release: 'Slowly release and rest' },
};
function voiceCommands(mode) {
  return sportCommands(mode, { active: pref('goCue').value, rest: pref('restCue').value });
}

function previewCommands() {
  const commands = voiceCommands(field('mode').value);
  const plan = planFromSetup();
  return {
    countdown: [3, 2, 1].map((seconds) => countdownDigit(seconds, commands)),
    active: voiceCue('active', plan.active, commands),
    rest: voiceCue('rest', plan.rest, commands),
  };
}

function save() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      setup: values(setup, workoutNames), preferences: { ...savedCueOptions, ...savedPreferences }, favorites, cueDefaults: 2,
    }));
    return true;
  } catch {
    return false;
  }
}

function intervalSeconds(kind, config) {
  return secondsFromDuration(...durationUnits.map((unit) => {
    const name = kind + unit;
    return config ? config[name] : field(name).value;
  }));
}

function durationEntries(kind, seconds) {
  const parts = durationParts(seconds);
  return Object.fromEntries(durationUnits.map((unit, index) => [
    kind + unit, String(parts[index]).padStart(2, '0'),
  ]));
}

function normalizeSavedDurations(config) {
  if (!config) return;
  const active = limitIntervalSeconds(intervalSeconds('active', config));
  const rest = limitIntervalSeconds(intervalSeconds('rest', config));
  Object.assign(config, durationEntries('active', active), durationEntries('rest', rest));
}

function setIntervalDuration(kind, seconds) {
  apply(setup, durationEntries(kind, limitIntervalSeconds(seconds)));
}

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    normalizeSavedDurations(saved?.setup);
    apply(setup, saved?.setup);
    const storedPreferences = saved?.preferences;
    for (const name of Object.keys(savedCueOptions)) {
      if (typeof storedPreferences?.[name] === typeof savedCueOptions[name]) savedCueOptions[name] = storedPreferences[name];
    }
    if (saved?.cueDefaults !== 2 && storedPreferences?.volume === '65' &&
        storedPreferences.vibration === false && storedPreferences.pattern === 'activity') {
      storedPreferences.volume = '100';
      storedPreferences.vibration = true;
    }
    if (storedPreferences && !['sound', 'voice', 'silent'].includes(storedPreferences.audioMode)) {
      storedPreferences.audioMode = storedPreferences.voice ? 'voice'
        : storedPreferences.sound === false ? 'silent' : 'sound';
    }
    if (storedPreferences?.audioMode === 'silent') {
      storedPreferences.audioMode = 'sound';
      storedPreferences.volume = '0';
    }
    // Retain legacy free text locally and migrate matching recorded commands.
    for (const [oldName, name] of [['goWord', 'goCue'], ['restWord', 'restCue']]) {
      const word = storedPreferences?.[oldName];
      if (typeof word !== 'string') continue;
      savedCueOptions[oldName] = word;
      const match = [...pref(name).options].find(({ value }) => Object.values(cueLabels)
        .some((labels) => labels[value].toLowerCase() === word.trim().toLowerCase()));
      if (match && !storedPreferences[name] && !(oldName === 'restWord' && word === 'Rest')) {
        storedPreferences[name] = match.value;
      }
    }
    apply(preferences, storedPreferences);
    favorites = readFavorites(saved);
  } catch {
    // Local storage may be disabled. The timer can still run.
  }
}

function applyTheme() {
  const theme = pref('theme').value;
  const dark = screen === 'welcome' || theme === 'dark' || (theme === 'auto' && themeQuery.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  androidMessage('theme', { dark });
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
    meta.content = dark ? '#080b16' : '#f3f6fc';
  });
}

function updateSettings() {
  applyTheme();
  const unlimited = field('unlimited').checked;
  field('rounds').disabled = unlimited;
  setup.querySelectorAll('[data-adjust="rounds"]').forEach((button) => { button.disabled = unlimited; });
  updateSummary();
  const voice = audioMode() === 'voice';
  byId('voice-language').hidden = !voice;
  const labels = cueLabels[voiceLanguage()];
  for (const option of byId('custom-voice').querySelectorAll('option')) setText(option, labels[option.value]);
  const { active, rest } = previewCommands();
  setText(byId('audio-description'), voice ? '3 · 2 · 1 · ' + labels[active] + ' / ' + labels[rest] : 'Tones at interval changes.');
  byId('play-voice').disabled = !audioVolume();
  setText(byId('preview-status'), audioVolume() ? '' : 'Volume is off.');
  byId('voice-preview').hidden = !voice || workoutIsRunning();
  byId('custom-voice').hidden = field('mode').value !== 'custom' || !voice;
  byId('vibration-setting').hidden = !canVibrate;
  byId('wake-setting').hidden = !canWake;
}

function planFromSetup() {
  return {
    active: intervalSeconds('active') * 1000,
    rest: intervalSeconds('rest') * 1000,
    rounds: field('unlimited').checked ? Infinity : Number(field('rounds').value),
    prep: Number(pref('prep').value) * 1000,
  };
}

function updateSummary() {
  const { active, rest, rounds, prep } = planFromSetup();
  const summary = byId('workout-summary');
  const overage = roundOverageSeconds(active / 1000, rest / 1000);
  setText(byId('round-limit'), overage
    ? 'Shorten active time or rest by ' + formatTime(overage) + ' to stay within 24 hours per round.'
    : '');
  const mode = field('mode');
  const current = mode.selectedOptions[0] ?? mode.options[0];
  setText(byId('activity-label'), current.text);
  byId('activity').setAttribute('aria-label', 'Activity: ' + current.text);
  const valid = !overage && active >= 1000 && (rounds === Infinity || (rounds > 0 && field('rounds').validity.valid))
    && pref('prep').validity.valid && durationNames.every((name) => field(name).validity.valid);
  const { total, segments } = valid ? preview({ active, rest, rounds, prep }) : { total: 0, segments: [] };
  drawPlan(byId('segments'), segments);
  byId('prep-key').hidden = !segments.some(([kind]) => kind === 'prep');
  const time = !valid ? '–:–' : total === Infinity ? '∞' : formatTime(total / 1000);
  summary.classList.toggle('wide', time.length > 5);
  summary.classList.toggle('long', time.length > 8);
  setText(summary, time);
  setText(byId('plan-rounds'), rounds === Infinity ? 'Unlimited' :
    !valid ? 'Check intervals' : rounds + (rounds === 1 ? ' round' : ' rounds'));
}

const activities = byId('activities');
const activityIcons = {
  general: 'M2 12h5l3-9 4 18 3-9h5',
  running: 'M14 4a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0M5 10l3-3 5 1-3 6 5 2-1 6M13 8l3 4h5M9 16l-2 3H2',
  swimming: 'M2 16q2-2 5 0t5 0 5 0 5 0M2 20q2-2 5 0t5 0 5 0 5 0M4 13l7-5-3-3-4 1M11 8l4 4M16 8a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  stretching: 'M10 5a2 2 0 1 0 4 0 2 2 0 1 0-4 0M3 5q9 10 18 0M12 10v5l-7 4 7 1 7-1-7-4',
  hiit: 'M2 10v4M5 6v12M8 8v8M8 12h8M16 8v8M19 6v12M22 10v4',
  custom: 'M4 7h16M4 17h16M8 4v6M16 14v6',
};
for (const option of field('mode').options) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.mode = option.value;
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + activityIcons[option.value] + '"/></svg>';
  button.append(option.text);
  button.addEventListener('click', () => {
    field('mode').value = option.value;
    field('mode').dispatchEvent(new Event('input', { bubbles: true }));
    activities.close();
  });
  byId('activity-list').append(button);
}
byId('activity').addEventListener('click', () => {
  for (const button of activities.querySelectorAll('[data-mode]')) {
    button.setAttribute('aria-pressed', String(field('mode').value === button.dataset.mode));
  }
  activities.showModal();
  activities.querySelector('[aria-pressed="true"]')?.focus();
});
for (const dialog of [activities, favoritePicker]) {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}

function clearError(form, error) {
  const previous = form.querySelector('[aria-invalid="true"]');
  previous?.removeAttribute('aria-invalid');
  previous?.removeAttribute('aria-describedby');
  error.hidden = true;
  error.textContent = '';
}

function showError(form, error, input, message) {
  clearError(form, error);
  error.textContent = message;
  error.hidden = false;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', error.id);
  input.focus();
  return false;
}

function clearResolvedSetupError() {
  const invalid = setup.querySelector('[aria-invalid="true"]');
  if (invalid?.validity.valid && (invalid.name !== 'activeSeconds' || planFromSetup().active > 0)) {
    clearError(setup, byId('setup-error'));
  }
}

function checkSetup() {
  const error = byId('setup-error');
  const invalidTime = durationNames.find((name) => !field(name).validity.valid);
  if (invalidTime) {
    return showError(setup, error, field(invalidTime), 'Enter up to two digits in each time field.');
  }
  const { active, rest } = planFromSetup();
  if (roundOverageSeconds(active / 1000, rest / 1000)) {
    clearError(setup, error);
    updateSummary();
    byId('round-limit').focus();
    return false;
  }
  if (active < 1000) {
    return showError(setup, error, field('activeSeconds'), 'Set an active interval of at least one second.');
  }
  if (!field('rounds').validity.valid) {
    return showError(setup, error, field('rounds'), 'Enter a round count from 1 to 9,999, or select Unlimited.');
  }
  clearError(setup, error);
  return true;
}

function favoriteLabel(config) {
  const label = [...field('mode').options].find((option) => option.value === config.mode)?.text ?? 'General';
  const active = intervalSeconds('active', config);
  const rest = intervalSeconds('rest', config);
  const rounds = config.unlimited ? 'Unlimited' : config.rounds + (Number(config.rounds) === 1 ? ' round' : ' rounds');
  return label + ' · ' + formatTime(active) + ' / ' + formatTime(rest) + ' · ' + rounds;
}

function readFavorites(saved) {
  if (!Array.isArray(saved?.favorites)) return [];
  return saved.favorites.filter((item) => item?.config && typeof item.config === 'object')
    .map(({ config }) => {
      normalizeSavedDurations(config);
      return { config, label: favoriteLabel(config) };
    });
}

// Keep another open tab from overwriting newly saved workouts with an older list.
window.addEventListener('storage', (event) => {
  if (event.key !== storageKey && event.key !== null) return;
  try {
    const updated = readFavorites(JSON.parse(localStorage.getItem(storageKey)));
    if (JSON.stringify(updated) === JSON.stringify(favorites)) return;
    favorites = updated;
    updateFavorites();
    byId('favorite-status').textContent = '';
  } catch { /* Keep this tab's workouts if storage is unavailable. */ }
});

function updateFavorites(index = null) {
  selectedFavorite = index;
  byId('favorite-empty').hidden = favorites.length !== 0;
  favoriteList.hidden = byId('favorite-count').hidden = favorites.length === 0;
  byId('favorite-count').textContent = favorites.length;
  byId('delete-favorite').hidden = index === null;
  favoriteList.replaceChildren(...favorites.map(({ label }, position) => {
    const item = document.createElement('li');
    const button = document.createElement('button');
    const title = document.createElement('strong');
    const details = document.createElement('span');
    const [activity, ...summary] = label.split(' · ');
    button.type = 'button';
    button.className = 'favorite-item';
    button.dataset.favorite = position;
    button.setAttribute('aria-pressed', String(position === index));
    title.textContent = activity;
    details.textContent = summary.join(' · ');
    button.append(title, details);
    item.append(button);
    return item;
  }));
}

favoriteToggle.addEventListener('click', () => favoritePicker.showModal());

function saveFavorite() {
  if (!checkSetup()) return;
  const config = values(setup, workoutNames);
  const label = favoriteLabel(config);
  let index = favorites.findIndex((item) => workoutNames.every((name) => item.config[name] === config[name]));
  if (index === -1) index = favorites.push({ config, label }) - 1;
  updateFavorites(index);
  byId('favorite-status').textContent = save() ? 'Workout saved.' : 'Workout saved for this visit only.';
}

byId('save-favorite').addEventListener('click', saveFavorite);
byId('save-first-favorite').addEventListener('click', () => {
  favoritePicker.close();
  saveFavorite();
});

favoriteList.addEventListener('click', (event) => {
  const button = event.target.closest('[data-favorite]');
  if (!button) return;
  const index = Number(button.dataset.favorite);
  apply(setup, favorites[index].config);
  updateFavorites(index);
  clearError(setup, byId('setup-error'));
  updateSettings();
  save();
  favoritePicker.close();
  favoriteToggle.focus();
  byId('favorite-status').textContent = 'Saved workout loaded.';
});

byId('delete-favorite').addEventListener('click', () => {
  if (selectedFavorite === null) return;
  favorites.splice(selectedFavorite, 1);
  updateFavorites();
  save();
  favoriteToggle.focus();
  byId('favorite-status').textContent = 'Saved workout removed.';
});

setup.addEventListener('focusin', (event) => {
  const input = event.target;
  if (input.dataset.interval) input.select();
});

setup.addEventListener('beforeinput', (event) => {
  if (event.target.dataset.interval && event.data && /[^0-9]/.test(event.data)) event.preventDefault();
});

setup.addEventListener('paste', (event) => {
  if (event.target.dataset.interval && !/^[0-9]{1,2}$/.test(event.clipboardData?.getData('text') ?? '')) {
    event.preventDefault();
  }
});

setup.addEventListener('input', (event) => {
  const input = event.target;
  const kind = input.dataset.interval;
  if (kind) {
    input.value = input.value.replace(/[^0-9]/g, '').slice(0, 2);
    if (input.value.length === 2) setIntervalDuration(kind, intervalSeconds(kind));
  }
  clearResolvedSetupError();
  updateSettings();
  if (selectedFavorite !== null) updateFavorites();
  save();
});

setup.addEventListener('focusout', (event) => {
  const kind = event.target.dataset.interval;
  if (!kind) return;
  setIntervalDuration(kind, intervalSeconds(kind));
  clearResolvedSetupError();
  updateSummary();
  save();
});

setup.addEventListener('click', (event) => {
  const button = event.target.closest('[data-adjust]');
  if (!button) return;
  const { adjust, delta } = button.dataset;
  if (adjust === 'rounds') {
    const rounds = Number(field('rounds').value) || 1;
    field('rounds').value = Math.max(1, Math.min(9999, rounds + Number(delta)));
  } else {
    const minimum = adjust === 'active' ? 1 : 0;
    setIntervalDuration(adjust, Math.max(minimum, intervalSeconds(adjust) + Number(delta)));
  }
  clearResolvedSetupError();
  updateFavorites();
  updateSummary();
  save();
});

function persistPreferences() {
  updateSettings();
  if (!preferences.checkValidity()) return;
  savedPreferences = values(preferences, preferenceNames);
  save();
}

preferences.addEventListener('change', (event) => {
  if (['audioMode', 'voiceLanguage', 'volume', 'goCue', 'restCue'].includes(event.target.name)) {
    silenceFeedback();
    if (workoutIsRunning()) enableAudio();
  }
  if (event.target.name === 'awake') {
    if (pref('awake').checked) void keepAwake();
    else releaseAwake();
  }
  persistPreferences();
});
byId('play-voice').addEventListener('click', () => {
  if (audioMode() !== 'voice' || workoutIsRunning()) return;
  enableAudio();
  const { countdown, active, rest } = previewCommands();
  void voicePlayer.play([...countdown, active, rest]);
});
preferences.addEventListener('input', () => {
  const invalid = preferences.querySelector('[aria-invalid="true"]');
  if (!invalid || invalid.validity.valid) clearError(preferences, byId('settings-error'));
});
preferences.addEventListener('submit', (event) => {
  event.preventDefault();
  const invalid = [...preferences.elements].find((input) => input.willValidate && !input.validity.valid);
  if (invalid) {
    invalid.closest('.row').after(byId('settings-error'));
    showError(preferences, byId('settings-error'), invalid, 'Enter preparation time from 0 to 60 seconds.');
    return;
  }
  persistPreferences();
  goBack();
});

document.addEventListener('pointerdown', (event) => {
  const button = event.target.closest('button:not(:disabled), summary, a, .toggle, .audio-options label, .row');
  if (!button || event.pointerType !== 'touch' || !event.isPrimary || !canVibrate || !savedCueOptions.touch) return;
  if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
  if (button.classList.contains('start') && pref('vibration').checked && !session) return;
  activeTouch = event.pointerId;
  vibrate(touchPatterns[button.dataset.touch ?? 'action']);
});
document.addEventListener('pointerup', (event) => {
  if (activeTouch === event.pointerId) activeTouch = null;
});
document.addEventListener('pointercancel', (event) => {
  if (activeTouch !== event.pointerId) return;
  activeTouch = null;
  vibrate(0);
});

function vibrate(pattern) {
  if (android) androidMessage('touch', { pattern });
  else if (canVibrate) navigator.vibrate(pattern);
}

function enableAudio() {
  if (!audioType || !audioVolume()) return;
  try {
    audio ??= new audioType();
    audio.resume().catch(() => {});
    if (audioMode() === 'voice') voicePlayer.preload();
  } catch {
    audio = null;
  }
}

function tone(kind) {
  if (!session || session.pausedAt !== null || audioMode() !== 'sound' || !audio) return;
  if (audio.state !== 'running') {
    const current = session;
    const cueTime = performance.now();
    audio.resume().then(() => {
      if (session === current && session?.pausedAt === null && performance.now() - cueTime <= 300 && audio.state === 'running') {
        tone(kind);
      }
    }).catch(() => {});
    return;
  }
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const start = audio.currentTime;
  const { frequency, seconds } = cues[kind];
  const level = audioVolume() * 0.82;
  oscillator.type = 'triangle';
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(level, start + 0.035);
  gain.gain.setValueAtTime(level, start + seconds * 0.58);
  gain.gain.linearRampToValueAtTime(0, start + seconds);
  oscillator.connect(gain).connect(audio.destination);
  tones.add(oscillator);
  oscillator.addEventListener('ended', () => {
    tones.delete(oscillator);
    oscillator.disconnect();
    gain.disconnect();
  }, { once: true });
  oscillator.start(start);
  oscillator.stop(start + seconds);
}

function feedback(kind, duration = 0) {
  if (audioVolume()) {
    if (audioMode() === 'sound') tone(kind);
    else {
      const cue = voiceCue(kind, duration, voiceCommands(sessionMode));
      if (cue) void voicePlayer.play(cue, 1000);
    }
  }
  if (canVibrate && pref('vibration').checked) {
    const choice = savedCueOptions.pattern;
    const pattern = choice === 'activity' ? cues[kind].vibration
      : { short: 95, double: [100, 75, 100], long: 850 }[choice];
    navigator.vibrate(pattern);
  }
}

async function keepAwake() {
  if (android) {
    const enabled = workoutIsRunning() && !document.hidden && pref('awake').checked;
    if (nativeAwake !== enabled) androidMessage('screenAwake', { enabled });
    nativeAwake = enabled;
    return;
  }
  if (!workoutIsRunning() || !canWake || !pref('awake').checked ||
      document.visibilityState !== 'visible' || wakePending || (wake && !wake.released)) return;
  wakePending = true;
  const current = session;
  try {
    const requested = await navigator.wakeLock.request('screen');
    if (session !== current || document.hidden || !pref('awake').checked || !workoutIsRunning()) await requested.release();
    else wake = requested;
  } catch {
    // Browsers may deny the wake lock.
  } finally {
    wakePending = false;
    if (session && session !== current) void keepAwake();
  }
}

function releaseAwake() {
  if (nativeAwake) {
    androidMessage('screenAwake', { enabled: false });
    nativeAwake = false;
  }
  if (!wake) return;
  wake.release().catch(() => {});
  wake = null;
}

function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}

const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function celebrate() {
  const dial = byId('dial');
  if (dial.querySelector('.spark')) return;
  for (let i = 0; i < 30; i++) {
    const spark = document.createElement('span');
    spark.className = 'spark';
    spark.style.setProperty('--tone', ['var(--active)', 'var(--rest)', 'var(--prep)'][i % 3]);
    spark.style.setProperty('--angle', i * 12 + 'deg');
    spark.style.setProperty('--delay', (i % 4) * 55 + 'ms');
    dial.append(spark);
  }
}

function renderWorkout(state) {
  const labels = { ready: 'Get ready', active: 'Active', rest: 'Rest', complete: 'Workout complete' };
  const previous = workout.dataset.phase;
  workout.dataset.phase = state.paused ? 'paused' : state.kind;
  const [next, duration] = nextInterval(session.plan, state);
  setText(byId('next-label'), next);
  setText(byId('next-time'), duration);
  setText(byId('phase'), state.paused ? 'Paused · ' + labels[state.kind] : labels[state.kind]);
  const showHours = state.end - state.start >= 3600 * 1000;
  const remaining = formatTime(Math.ceil(state.remaining / 1000), showHours);
  const countdown = byId('time');
  countdown.classList.toggle('wide', showHours);
  if (!state.paused && state.kind !== 'complete' && state.remaining <= 3000 &&
      countdown.textContent !== remaining && !reduceMotion.matches) {
    countdown.animate([{ transform: 'scale(1.07)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'ease-out' });
  }
  setText(countdown, state.kind === 'complete' ? '' : remaining);
  byId('time').hidden = state.kind === 'complete';
  const rounds = session.plan.rounds;
  const roundLabel = rounds === Infinity ? 'Round ' + state.round : 'Round ' + state.round + ' of ' + rounds;
  const completedRounds = state.round === 1 ? '1 round complete' : state.round + ' rounds complete';
  setText(byId('round-info'), state.kind === 'complete' ? completedRounds : roundLabel);
  const completion = state.kind === 'complete' ? 1 : (state.elapsed - state.start) / (state.end - state.start);
  byId('progress').value = completion;
  const sweep = workout.querySelector('.sweep');
  const changed = previous !== workout.dataset.phase || state.round !== Number(workout.dataset.round);
  if (changed) workout.dataset.round = state.round;
  sweep.style.transitionDuration = changed || state.paused ? '0ms' : '100ms';
  sweep.style.strokeDashoffset = state.kind === 'complete' ? 0 : completion;
  if (changed && !reduceMotion.matches) {
    if (state.kind === 'complete') celebrate();
    workout.querySelector('.dial-face').animate(
      [{ transform: 'scale(.94)', opacity: .7 }, { transform: 'scale(1)', opacity: 1 }],
      { duration: 290, easing: 'ease-out' });
  }
  setText(pause, state.kind === 'complete' ? 'Repeat' : state.paused ? 'Resume' : 'Pause');
  setText(stop, state.kind === 'complete' ? 'Done' : 'End workout');
}

function render() {
  clearTimeout(tick);
  if (!session) return;
  const state = session.snapshot();
  if (screen === 'workout' && !document.hidden) renderWorkout(state);
  if (screen === 'setup') updateHomeAction(state);
  const phaseKey = state.kind + ':' + state.round;
  const maxLateness = document.hidden ? 950 : 300;
  if (!android && !state.paused) {
    const entered = phaseKey !== lastPhase;
    if (entered && state.elapsed - state.start <= maxLateness && (state.kind !== 'complete' || savedCueOptions.finish)) {
      feedback(state.kind, state.end - state.start);
    }
    if (audioMode() === 'voice') {
      const edge = warningAt(state, 'countdown', entered ? state.start - 1 : lastElapsed, maxLateness);
      const cue = countdownCue(state, edge, voiceCommands(sessionMode));
      if (cue && audioVolume()) {
        const cueRemaining = state.end - state.elapsed - (edge.seconds - 1) * 1000;
        void voicePlayer.play(cue, cueRemaining);
      }
    } else if (!entered) {
      if (warningAt(state, warningSetting(), lastElapsed, maxLateness)) {
        feedback('warning');
      }
    }
  }
  lastPhase = phaseKey;
  lastElapsed = state.elapsed;
  if (state.kind === 'complete') {
    releaseAwake();
    if (screen === 'settings') updateSettings();
  } else if (!state.paused) {
    const untilDigit = state.remaining % 1000 || 1000;
    const refreshInterval = document.hidden || screen !== 'workout' ? 1000 : 100;
    tick = setTimeout(render, Math.max(10, Math.min(refreshInterval, untilDigit, state.remaining)));
  }
}

function silenceFeedback() {
  for (const oscillator of tones) oscillator.stop();
  tones.clear();
  if (audio?.state === 'running') audio.suspend().catch(() => {});
  voicePlayer.stop();
  if (!android && canVibrate) navigator.vibrate(0);
}

function pauseSession() {
  if (android) {
    androidMessage('pause');
    return;
  }
  session.pause();
  clearTimeout(tick);
  releaseAwake();
  silenceFeedback();
}

function resumeSession() {
  if (android) {
    androidMessage('resume');
    return;
  }
  enableAudio();
  session.resume();
  void keepAwake();
}

function workoutIsRunning() {
  const state = session?.snapshot();
  return Boolean(state && !state.paused && state.kind !== 'complete');
}

function updateHomeAction(state = session?.snapshot()) {
  const inProgress = state && state.kind !== 'complete';
  const label = !inProgress ? 'Start workout' : state.paused ? 'Resume workout' : 'Return to workout';
  setText(byId('start-label'), label);
  endFromSetup.hidden = !inProgress;
}

function refreshHeader() {
  document.querySelector('.heading').classList.toggle('scrolled', byId('main').scrollTop > 0);
}

function warningSetting() {
  return savedCueOptions.warning === 'custom' ? savedCueOptions.warningSeconds : savedCueOptions.warning;
}

function standaloneWelcome() {
  return screen === 'welcome' && history.state?.welcomeFromSettings !== true;
}

function showScreen(next) {
  if (screen === next) return;
  const previous = screen;
  if (previous === 'setup') {
    if (favoritePicker.open) favoritePicker.close();
    setupScroll = byId('main').scrollTop;
  }
  if (previous === 'welcome') {
    try { localStorage.setItem(welcomeKey, '1'); } catch { /* Storage is optional. */ }
  }
  if (previous === 'settings') {
    if (!workoutIsRunning()) silenceFeedback();
    if (preferences.checkValidity()) persistPreferences();
    else apply(preferences, savedPreferences);
    clearError(preferences, byId('settings-error'));
    updateSettings();
  }

  const depth = history.state?.intervalDepth ?? 0;
  document.documentElement.dataset.direction = depth < screenDepth ? 'back' : 'forward';
  screenDepth = depth;
  screen = next;
  document.documentElement.dataset.screen = next;
  applyTheme();
  for (const [name, element] of Object.entries(screens)) element.hidden = name !== next;
  bottomNav.hidden = standaloneWelcome();
  favoriteToggle.hidden = settingsButton.hidden = next !== 'setup';
  backButton.hidden = homeButton.hidden = next === 'setup';
  if (next === 'setup') updateHomeAction();
  if (next === 'settings') updateSettings();
  if (session) render();
  byId('main').scrollTo(0, next === 'setup' ? setupScroll : 0);
  refreshHeader();
  const target = next === 'setup'
    ? (previous === 'settings' ? settingsButton : setup.querySelector('.start')) : headings[next];
  if (previous || next !== 'setup') target.focus({ preventScroll: true });
}

function openScreen(next) {
  if (returning || screen === next) return;
  const depth = (history.state?.intervalDepth ?? 0) + 1;
  history.pushState({ intervalScreen: next, intervalDepth: depth,
    welcomeFromSettings: next === 'welcome' && screen === 'settings' }, '', '#' + next);
  showScreen(next);
}

function goBack() {
  if (screen === 'setup' || returning) return;
  returning = true;
  history.back();
}

function goHome() {
  if (returning) return;
  if (standaloneWelcome()) {
    history.replaceState({ intervalScreen: 'setup', intervalDepth: 0 }, '', location.pathname + location.search);
    showScreen('setup');
    return;
  }
  if (screen === 'setup') {
    byId('main').scrollTo(0, 0);
    headings.setup.focus({ preventScroll: true });
    return;
  }
  returning = true;
  history.go(-(history.state?.intervalDepth || 1));
}

settingsButton.addEventListener('click', () => openScreen('settings'));
homeButton.addEventListener('click', goHome);
byId('welcome-start').addEventListener('click', goHome);
settings.querySelector('.settings-links').addEventListener('click', (event) => {
  const link = event.target.closest('[data-screen]');
  if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openScreen(link.dataset.screen);
});
backButton.addEventListener('click', goBack);
window.addEventListener('popstate', (event) => {
  returning = false;
  let next = event.state?.intervalScreen;
  if (next === 'workout' && !session) {
    history.replaceState({ intervalScreen: 'setup', intervalDepth: 0 }, '', location.pathname + location.search);
    next = 'setup';
  }
  showScreen(Object.hasOwn(screens, next) ? next : 'setup');
});
byId('main').addEventListener('scroll', refreshHeader, { passive: true });
themeQuery.addEventListener('change', updateSettings);

function start(plan, mode) {
  if (android) {
    if (nativeStarting) return;
    nativeStarting = true;
    sessionMode = mode;
    ignoredNativeId = nativeId;
    androidMessage('start', {
      active: plan.active / 1000, rest: plan.rest / 1000, prep: plan.prep / 1000,
      rounds: plan.rounds === Infinity ? 0 : plan.rounds,
      mode, voice: audioMode() === 'voice', volume: Number(pref('volume').value),
      vibration: pref('vibration').checked, pattern: savedCueOptions.pattern,
      finish: savedCueOptions.finish, warning: warningSetting(),
      language: voiceLanguage(), goCue: voiceCommands(mode).active, restCue: voiceCommands(mode).rest,
    });
    return;
  }
  enableAudio();
  session = new Workout(plan);
  sessionMode = mode;
  lastPhase = null;
  lastElapsed = -1;
  if (screen === 'workout') render();
  else openScreen('workout');
  void keepAwake();
}

setup.addEventListener('submit', (event) => {
  event.preventDefault();
  if (returning) return;
  if (session && session.snapshot().kind !== 'complete') {
    if (session.pausedAt !== null) resumeSession();
    openScreen('workout');
    return;
  }
  if (!checkSetup()) return;
  save();
  start(planFromSetup(), field('mode').value);
});
pause.addEventListener('click', () => {
  if (!session || returning) return;
  if (session.snapshot().kind === 'complete') {
    start(session.plan, sessionMode);
    return;
  }
  if (session.pausedAt === null) pauseSession();
  else resumeSession();
  render();
});
function endSession() {
  if (android) {
    ignoredNativeId = nativeId;
    nativeId = null;
    androidMessage('stop');
  }
  session = null;
  clearTimeout(tick);
  releaseAwake();
  silenceFeedback();
}

stop.addEventListener('click', () => {
  if (returning) return;
  endSession();
  goBack();
});
endFromSetup.addEventListener('click', () => {
  endSession();
  updateHomeAction();
  setup.querySelector('.start').focus();
});

document.addEventListener('visibilitychange', () => {
  if (!session) return;
  if (document.hidden) releaseAwake();
  else if (workoutIsRunning()) {
    if (!android) enableAudio();
    void keepAwake();
  }
  render();
});

load();
updateFavorites();
updateSettings();
savedPreferences = values(preferences, preferenceNames);
history.scrollRestoration = 'manual';
const direct = location.hash.slice(1);
const baseURL = location.pathname + location.search;
const isSecondary = secondaryScreens.includes(direct);
const recognized = direct === 'settings' || isSecondary;
function showStandaloneWelcome() {
  history.replaceState({ intervalScreen: 'welcome', intervalDepth: 0 }, '', '#welcome');
  showScreen('welcome');
}
if (direct === 'welcome' && history.state?.welcomeFromSettings !== true) {
  showStandaloneWelcome();
} else if (recognized && history.state?.intervalScreen === direct && history.state?.intervalDepth > 0) {
  showScreen(direct);
} else {
  history.replaceState({ intervalScreen: 'setup', intervalDepth: 0 }, '', baseURL);
  if (isSecondary) {
    history.pushState({ intervalScreen: 'settings', intervalDepth: 1 }, '', '#settings');
    openScreen(direct);
  } else if (direct === 'settings') {
    openScreen('settings');
  } else if (!direct) {
    let seen = false;
    try { seen = localStorage.getItem(welcomeKey) === '1'; } catch { /* Storage is optional. */ }
    if (!seen) showStandaloneWelcome();
  }
}
if (!screen) showScreen('setup');
if (android) {
  window.intervalAndroidBack = () => {
    if (favoritePicker.open) favoritePicker.close();
    else if (activities.open) activities.close();
    else if (screen !== 'setup' && !standaloneWelcome()) goBack();
    else return false;
    return true;
  };
  const overlay = byId('android-overlay');
  overlay.closest('label').hidden = false;
  overlay.addEventListener('change', () => androidMessage('overlay', { enabled: overlay.checked }));
  window.intervalAndroidPreferences = (settings) => {
    overlay.checked = settings.overlay;
    try {
      if (settings.active === undefined || localStorage.getItem(storageKey)) return;
      setIntervalDuration('active', settings.active);
      setIntervalDuration('rest', settings.rest);
      apply(setup, { unlimited: settings.rounds === 0, rounds: settings.rounds || 10 });
      apply(preferences, { audioMode: settings.voice ? 'voice' : 'sound', vibration: settings.vibration });
      savedPreferences = values(preferences, preferenceNames);
      save();
      updateSettings();
    } catch { /* Storage is optional. */ }
  };
  window.intervalAndroidStartFailed = () => {
    nativeStarting = false;
    ignoredNativeId = null;
    setText(byId('native-workout-error'), 'Could not start the workout. Try again.');
  };
  window.intervalAndroidState = (snapshot) => {
    if (!snapshot) {
      if (nativeStarting || !session || session.snapshot().kind === 'complete') return;
      session = null;
      nativeId = null;
      clearTimeout(tick);
      releaseAwake();
      if (screen === 'workout') goBack();
      else updateHomeAction();
      return;
    }
    if (snapshot.id === ignoredNativeId) return;
    const newWorkout = nativeId !== snapshot.id;
    nativeId = snapshot.id;
    nativeStarting = false;
    setText(byId('native-workout-error'), '');
    const now = performance.now();
    if (newWorkout) {
      sessionMode = snapshot.mode;
      session = new Workout({
        active: snapshot.active, rest: snapshot.rest, prep: snapshot.prep,
        rounds: snapshot.rounds || Infinity,
      });
    }
    session.origin = now - snapshot.elapsed;
    session.pausedAt = snapshot.paused ? now : null;
    if (newWorkout && screen !== 'workout') openScreen('workout');
    else render();
    void keepAwake();
  };
  androidMessage('ready');
} else if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
}
