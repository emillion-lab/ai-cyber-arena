// Optional "learning" for the agents. No model weights change: an agent writes a short lesson after
// seeing how its previous turn went, and the arena shows those notes to it again on later turns.
//   off   - no notes (default)
//   turn  - lessons from the previous turns of this battle
//   diary - the same, plus notes kept from earlier battles (this browser)
//   file  - the same, plus the shared lesson file data/lessons.json

export const LEARN_MODES = ['off', 'turn', 'diary', 'file'];
export const NOTE_MAX = 220;
export const DIARY_MAX = 8;

export function cleanNote(s) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NOTE_MAX);
}

export function cleanLearning(x) {
  const mode = (v) => (LEARN_MODES.includes(v) ? v : 'off');
  return { red: mode(x && x.red), blue: mode(x && x.blue) };
}

export function cleanDiary(x) {
  const list = (v) => (Array.isArray(v) ? v.map(cleanNote).filter(Boolean).slice(-DIARY_MAX) : []);
  return { red: list(x && x.red), blue: list(x && x.blue) };
}

// Notes added to one side's observation. Only things that side is allowed to know.
export function addNotes(state, obs, role) {
  const mode = state.learning ? state.learning[role] : 'off';
  if (mode === 'off') return obs;
  obs.lessonsFromThisBattle = state.history.map((h) => h[role].lesson).filter(Boolean).slice(-5);
  if (mode === 'diary' || mode === 'file') obs.notesFromEarlierBattles = [...state.diary[role]];
  const last = state.history[state.history.length - 1];
  if (role === 'blue' && last) {
    obs.lastTurnOutcome = { action: last.blue.action, target: last.blue.target, moneyStoppedEUR: last.frozen, moneyLostEUR: last.settled };
  }
  return obs;
}

export function setLesson(state, role, text) {
  const last = state.history[state.history.length - 1];
  const note = cleanNote(text);
  if (last && note && state.learning && state.learning[role] !== 'off') last[role].lesson = note;
}

// The diary entries to keep after a finished battle: the agent's own lessons plus the plain result.
export function diaryEntries(view, role) {
  const own = [...new Set(view.history.map((h) => h[role].lesson).filter(Boolean))].slice(-3);
  const sum = (k) => view.history.reduce((a, h) => a + (h[k] || 0), 0);
  const res = view.winner ? (view.winner === role ? 'won' : 'lost') : 'no winner';
  const line = `Battle of ${view.history.length} rounds: you ${res}. Money taken by attacker ${sum('settled')} EUR, stopped by defender ${sum('frozen')} EUR.`;
  return cleanDiary({ [role]: [...own, line] })[role];
}

// Every lesson from the saved battles plus the diary, as one readable JSON object.
export function collectLessons(battles, diary = {}) {
  const lessons = [];
  for (const b of battles) {
    for (const h of (b.view && b.view.history) || []) {
      for (const role of ['red', 'blue']) {
        const m = h[role];
        if (!m.lesson) continue;
        lessons.push({
          playedAt: new Date(b.playedAt || Date.now()).toISOString(), seed: b.view.seed, round: h.round, role,
          model: `${b.config[role].provider}:${b.config[role].model}`, mode: b.view.learning ? b.view.learning[role] : 'off',
          action: m.action, lesson: m.lesson, settledEUR: h.settled, frozenEUR: h.frozen,
        });
      }
    }
  }
  const notes = Object.fromEntries(Object.entries(diary).filter(([k]) => k !== 'done'));
  return { format: 'ai-cyber-arena-lessons/1', readme: 'Lessons are written by the models themselves and may be wrong. No model weights were changed.', lessons, diary: notes };
}
