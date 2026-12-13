const RING_ON_MS = 2000;
const RING_GAP_MS = 3000;
const RINGBACK_HZ = [440, 480];

function makeContext(): AudioContext | null {
  if (typeof window === 'undefined' || !('AudioContext' in window)) return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  const ctx = new Ctor();
  void ctx.resume();
  return ctx;
}

function ringVoice(ctx: AudioContext, at: number, durationMs: number, gainValue: number): void {
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);

  const oscs: OscillatorNode[] = [];
  const vibrato = ctx.createOscillator();
  const vibratoGain = ctx.createGain();
  vibrato.frequency.value = 6;
  vibratoGain.gain.value = 8;
  vibrato.connect(vibratoGain);

  for (const [freq, type, level] of [
    [440, 'sine', 0.5],
    [554.37, 'sine', 0.28],
    [880, 'triangle', 0.08],
  ] as const) {
    const osc = ctx.createOscillator();
    osc.type = type as OscillatorType;
    osc.frequency.value = freq;
    vibratoGain.connect(osc.frequency);
    const g = ctx.createGain();
    g.gain.value = level;
    osc.connect(g).connect(master);
    osc.start(at);
    osc.stop(at + durationMs / 1000 + 0.05);
    oscs.push(osc);
  }
  vibrato.start(at);
  vibrato.stop(at + durationMs / 1000 + 0.05);

  const end = at + durationMs / 1000;
  const attack = 0.04;
  master.gain.setValueAtTime(0, at);
  master.gain.linearRampToValueAtTime(gainValue, at + attack);
  master.gain.setValueAtTime(gainValue, end - 0.12);
  master.gain.linearRampToValueAtTime(0, end);
}

export function startRingtone(): () => void {
  const ctx = makeContext();
  if (!ctx) return () => {};

  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const schedule = () => {
    if (stopped) return;
    const now = ctx.currentTime;
    ringVoice(ctx, now + 0.02, RING_ON_MS, 0.22);
    timer = setTimeout(schedule, RING_ON_MS + RING_GAP_MS);
  };
  schedule();

  const vibratePattern = [700, 400, 700, 400, 700, 1200];
  let vibrateTimer: ReturnType<typeof setInterval> | null = null;
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    navigator.vibrate(vibratePattern);
    vibrateTimer = setInterval(() => navigator.vibrate(vibratePattern), 3200);
  }

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearTimeout(timer);
    if (vibrateTimer) clearInterval(vibrateTimer);
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(0);
    void ctx.close();
  };
  // Backstop: a ringtone whose owner was lost (stale async start, missed
  // settle broadcast) must never loop — or keep the phone vibrating —
  // forever. Server ring TTL is 45s; cap slightly above it.
  const capTimer = setTimeout(stop, 50_000);
  return () => {
    clearTimeout(capTimer);
    stop();
  };
}

export function startRingback(): () => void {
  const ctx = makeContext();
  if (!ctx) return () => {};

  const master = ctx.createGain();
  master.gain.value = 0.06;
  master.connect(ctx.destination);

  const oscs = RINGBACK_HZ.map((freq) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    osc.connect(master);
    osc.start();
    return osc;
  });

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const osc of oscs) {
      try { osc.stop(); } catch { void 0; }
    }
    void ctx.close();
  };
  // Backstop matching the caller-side ring timeout (45s): ringback must
  // never loop forever if the settle broadcast was missed.
  const capTimer = setTimeout(stop, 50_000);
  return () => {
    clearTimeout(capTimer);
    stop();
  };
}

export { RING_ON_MS, RING_GAP_MS };
