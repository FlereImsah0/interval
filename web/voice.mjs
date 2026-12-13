const cues = ['ready', 'three', 'two', 'one', 'go', 'stop', 'rest', 'run', 'walk', 'hold', 'relax', 'complete'];
const digits = ['one', 'two', 'three'];

export function voiceCue(kind, duration, commands = {}) {
  if (kind === 'ready') return duration > 3000 ? 'ready' : null;
  if (kind === 'complete') return 'complete';
  if (kind === 'active') return commands.active || 'go';
  return commands.rest || 'stop';
}

// A short phase can start on the same tick as a number. Only preparation
// yields that first tick to the countdown.
export function countdownCue(state, edge) {
  if (!edge || (state.kind !== 'ready' && state.end - edge.seconds * 1000 === state.start)) return null;
  return digits[edge.seconds - 1];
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
  async playMedia(queue, request) {
    this.media ??= new Audio();
    const start = performance.now();
    const playAt = async (index) => {
      if (request !== this.request) return;
      this.media.src = this.url(queue[index]).href;
      this.media.volume = this.volume();
      if (index + 1 < queue.length) {
        this.previewTimer = setTimeout(() => playAt(index + 1).catch(() => {}),
          Math.max(0, start + (index + 1) * 1000 - performance.now()));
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
      if (!context) return await this.playMedia(queue, request);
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
        source.start(start + index);
      });
      return true;
    } catch {
      return false;
    }
  }
}
