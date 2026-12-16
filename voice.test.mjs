import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { countdownCue, sportCommands, voiceCue, VoicePlayer } from './web/voice.mjs';

test('recorded voice cues can play in a hidden tab without an installed browser voice', async (t) => {
  const played = [];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url.pathname.split('/').pop());
    const data = await readFile(url);
    assert.equal(data.toString('ascii', 0, 4), 'RIFF');
    assert.ok(data.length > 44);
    return { ok: true, arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) };
  });
  const oldDocument = globalThis.document;
  globalThis.document = { hidden: true };
  t.after(() => { globalThis.document = oldDocument; });

  const gain = { gain: {}, connect() {} };
  const context = {
    currentTime: 50,
    state: 'running',
    decodeAudioData: async (data) => data,
    createGain: () => gain,
    createBufferSource() {
      return {
        connect: () => gain,
        addEventListener() {},
        start(time) { played.push(time); },
        stop() { played.push('stop'); },
      };
    },
  };
  let lang = 'en';
  const voice = new VoicePlayer(() => context, () => 1, () => lang);

  await voice.play('go');
  lang = 'hr';
  await voice.play('stop');
  assert.deepEqual(requests, ['en-go.wav', 'hr-stop.wav']);
  assert.deepEqual(played, [50, 'stop', 50]);
  assert.equal(gain.gain.value, 1);

  await voice.play('three', 0);
  assert.deepEqual(played, [50, 'stop', 50, 'stop']);
  await voice.play(['three', 'two', 'one', 'go', 'stop']);
  assert.deepEqual(played.slice(-5), [50, 51, 52, 53, 54]);
  await voice.play(['yoga-three', 'yoga-two', 'yoga-one', 'pose', 'release']);
  assert.deepEqual(played.slice(-5), [50, 51, 52, 53, 55]);
  voice.stop();
  assert.equal(voice.sources.size, 0);
});

test('the first second belongs to the command unless preparation starts on a digit', () => {
  for (const seconds of [1, 2, 3]) {
    const state = { start: 2000, end: 2000 + seconds * 1000 };
    assert.equal(voiceCue('ready', seconds * 1000), null);
    assert.ok(countdownCue({ ...state, kind: 'ready' }, { seconds }));
    assert.equal(countdownCue({ ...state, kind: 'active' }, { seconds }), null);
    assert.equal(countdownCue({ ...state, kind: 'rest' }, { seconds }), null);
  }
  assert.equal(voiceCue('ready', 4000), 'ready');
  assert.equal(voiceCue('active', 1000), 'go');
  assert.equal(voiceCue('rest', 1000), 'stop');
  assert.equal(voiceCue('active', 5000, { active: 'hold' }), 'hold');
  assert.equal(voiceCue('complete', 0), 'complete');
  assert.equal(countdownCue({ kind: 'rest', start: 0, end: 4000 }, { seconds: 3 }), 'three');
});

test('sports select their own cues without replacing custom commands', () => {
  const custom = { active: 'run', rest: 'walk' };
  assert.deepEqual(sportCommands('running', custom), { active: 'run', rest: 'stop' });
  assert.deepEqual(sportCommands('swimming', custom), { active: 'swim', rest: 'stop' });
  assert.deepEqual(sportCommands('custom', custom), custom);
  for (const mode of ['general', 'hiit']) {
    assert.deepEqual(sportCommands(mode, custom), { active: 'go', rest: 'stop' });
  }
});

test('yoga commands finish before the next number or phase', () => {
  const yoga = sportCommands('stretching');
  assert.equal(voiceCue('active', 2000, yoga), 'pose');
  assert.equal(voiceCue('rest', 3000, yoga), 'release');
  assert.equal(voiceCue('complete', 0, yoga), 'yoga-complete');
  assert.equal(voiceCue('active', 1000, yoga), 'hold');
  assert.equal(voiceCue('rest', 2000, yoga), 'relax');
  const digits = (kind, duration) => [3, 2, 1].map((seconds) =>
    countdownCue({ kind, start: 2000, end: 2000 + duration }, { seconds }, yoga));
  const calm = ['yoga-three', 'yoga-two', 'yoga-one'];
  assert.deepEqual(digits('ready', 3000), calm);
  assert.deepEqual(digits('active', 4000), [null, 'yoga-two', 'yoga-one']);
  assert.deepEqual(digits('rest', 4000), [null, null, 'yoga-one']);
  assert.deepEqual(digits('rest', 6000), calm);
  assert.deepEqual(digits('rest', 2000), [null, null, 'yoga-one']);
});

test('each language has a complete set of audible PCM cues that fit their slots', async () => {
  const limits = { pose: 2, release: 3, complete: 3.2, 'yoga-complete': 5 };
  for (const language of ['hr', 'en']) {
    for (const cue of ['ready', 'three', 'two', 'one', 'yoga-three', 'yoga-two', 'yoga-one',
      'go', 'stop', 'rest', 'run', 'walk', 'hold', 'relax', 'swim', ...Object.keys(limits)]) {
      const file = language + '-' + cue + '.wav';
      const wav = await readFile(new URL('./web/voice/' + file, import.meta.url));
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
      assert.equal(wav.readUInt16LE(20), 1);
      const duration = wav.readUInt32LE(40) / wav.readUInt32LE(28);
      assert.ok(duration > 0.25 && duration < (limits[cue] ?? 1), file);
      assert.ok(new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) / 2)
        .some((sample) => Math.abs(sample) > 16000), file);
    }
  }
});
