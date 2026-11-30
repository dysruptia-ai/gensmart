// Alert chimes synthesized with Web Audio (no audio files). Best effort: failures are swallowed.

const NOTE_DECAY = 0.45;
const NOTE_ATTACK = 0.01;

/** One bell-like note: a sine plus a 2x harmonic at a third of the gain, routed into `out`. */
function playNote(ctx: AudioContext, out: AudioNode, freq: number, start: number): void {
  const partials: Array<{ ratio: number; level: number }> = [
    { ratio: 1, level: 1 },
    { ratio: 2, level: 1 / 3 },
  ];
  for (const partial of partials) {
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq * partial.ratio;
    env.gain.setValueAtTime(0.0001, start);
    env.gain.exponentialRampToValueAtTime(partial.level, start + NOTE_ATTACK);
    env.gain.exponentialRampToValueAtTime(0.0001, start + NOTE_ATTACK + NOTE_DECAY);
    osc.connect(env).connect(out);
    osc.start(start);
    osc.stop(start + NOTE_ATTACK + NOTE_DECAY + 0.02);
  }
}

function playSequence(ctx: AudioContext, notes: Array<{ freq: number; at: number }>, peak: number): void {
  const master = ctx.createGain();
  master.gain.value = peak;
  master.connect(ctx.destination);
  const now = ctx.currentTime;
  for (const note of notes) playNote(ctx, master, note.freq, now + note.at);
}

/** Two-note chime (E5 → A5), ~0.6 s. */
export function playMessageChime(ctx: AudioContext): void {
  try {
    playSequence(ctx, [{ freq: 659.25, at: 0 }, { freq: 880, at: 0.14 }], 0.35);
  } catch {
    // Audio is best effort
  }
}

/** Ascending A5 → C#6 → E6 arpeggio played twice, ~1.3 s. */
export function playHandoffChime(ctx: AudioContext): void {
  try {
    const run = [880, 1108.73, 1318.51];
    const notes = [0, 0.65].flatMap((offset) => run.map((freq, i) => ({ freq, at: offset + i * 0.12 })));
    playSequence(ctx, notes, 0.45);
  } catch {
    // Audio is best effort
  }
}
