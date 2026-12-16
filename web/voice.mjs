const digits = ['one', 'two', 'three'];
const yogaDigits = digits.map((digit) => 'yoga-' + digit);
const cues = ['ready', ...digits, ...yogaDigits, 'go', 'stop', 'rest', 'run', 'walk', 'hold', 'relax', 'complete',
  'swim', 'pose', 'release', 'yoga-complete'];

export function countdownDigit(seconds, commands) {
  return (commands?.rest === 'release' ? yogaDigits : digits)[seconds - 1];
}

export function sportCommands(mode, custom) {
  if (mode === 'running') return { active: 'run', rest: 'stop' };
  if (mode === 'swimming') return { active: 'swim', rest: 'stop' };
  if (mode === 'stretching') return { active: 'pose', rest: 'release' };
  if (mode === 'custom') return custom;
  return { active: 'go', rest: 'stop' };
}

// Reserve whole beats for longer phrases, keeping the countdown on the timer's clock.
function cueSeconds(cue) {
  if (cue === 'pose') return 2;
  if (cue === 'release') return 3;
  return 1;
}

export function voiceCue(kind, duration, commands = {}) {
  if (kind === 'ready') return duration > 3000 ? 'ready' : null;
  if (kind === 'complete') return commands.rest === 'release' ? 'yoga-complete' : 'complete';
  const cue = kind === 'active' ? commands.active || 'go' : commands.rest || 'stop';
  if (duration > 0 && duration < cueSeconds(cue) * 1000) {
    if (cue === 'pose') return 'hold';
    if (cue === 'release') return 'relax';
  }
  return cue;
}

export function countdownCue(state, edge, commands) {
  if (!edge) return null;
  const duration = state.end - state.start;
  const command = voiceCue(state.kind, duration, commands);
  if (command && duration - edge.seconds * 1000 < cueSeconds(command) * 1000) return null;
  return countdownDigit(edge.seconds, commands);
}

export class VoicePlayer {
  constructor(context, volume, language) {
    this.context = context;
    this.volume = volume;
    this.language = language;
    this.buffers = new Map();
    this.request = 0;
    this.sources = new Set();
    this.media = null;
    this.previewTimer = null;
  }

  url(cue) {
    const file = (this.language() === 'hr' ? 'hr-' : 'en-') + cue;
    return new URL('./voice/' + file + '.wav', import.meta.url);
  }

  buffer(cue) {
    const url = this.url(cue);
    const file = url.href;
    if (!this.buffers.has(file)) {
      const context = this.context();
      const request = fetch(url)
        .then((response) => {
          if (!response.ok) throw new Error('Voice clip unavailable.');
          return response.arrayBuffer();
        })
        .then((data) => context.decodeAudioData(data));
      this.buffers.set(file, request);
      request.catch(() => this.buffers.delete(file));
    }
    return this.buffers.get(file);
  }

  preload() {
    if (!this.context()) return;
    for (const cue of cues) this.buffer(cue).catch(() => {});
  }

  stop() {
    this.request += 1;
    clearTimeout(this.previewTimer);
    this.media?.pause();
    for (const source of this.sources) source.stop();
    this.sources.clear();
  }

  // Legacy WebViews can play the same clips without a Web Audio context.
  async playMedia(queue, offsets, request) {
    this.media ??= new Audio();
    const start = performance.now();
    const playAt = async (index) => {
      if (request !== this.request) return;
      this.media.src = this.url(queue[index]).href;
      this.media.volume = this.volume();
      if (index + 1 < queue.length) {
        this.previewTimer = setTimeout(() => playAt(index + 1).catch(() => {}),
          Math.max(0, start + offsets[index + 1] * 1000 - performance.now()));
      }
      return this.media.play();
    };
    await playAt(0);
    return true;
  }

  async play(sequence, validFor = Infinity) {
    this.stop();
    const context = this.context();
    const request = this.request;
    const expires = performance.now() + validFor;
    const queue = Array.isArray(sequence) ? sequence : [sequence];
    if (!this.volume() || !queue.every((cue) => cues.includes(cue))) return false;
    try {
      const offsets = [0];
      for (const cue of queue) offsets.push(offsets.at(-1) + cueSeconds(cue));
      if (!context) return await this.playMedia(queue, offsets, request);
      const buffers = await Promise.all(queue.map((cue) => this.buffer(cue)));
      if (request !== this.request || performance.now() >= expires) return false;
      if (context.state !== 'running') await context.resume();
      if (request !== this.request || performance.now() >= expires) return false;
      const start = context.currentTime;
      buffers.forEach((buffer, index) => {
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = buffer;
        gain.gain.value = this.volume();
        source.connect(gain).connect(context.destination);
        source.addEventListener('ended', () => {
          this.sources.delete(source);
          source.disconnect();
          gain.disconnect();
        }, { once: true });
        this.sources.add(source);
        source.start(start + offsets[index]);
      });
      return true;
    } catch {
      return false;
    }
  }
}
