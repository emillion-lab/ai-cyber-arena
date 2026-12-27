// 10 kinds of task, each once in English and once in Bulgarian with other numbers.
// Answers are computed here and never sent to a model.
const fact = n => (n < 2 ? 1 : n * fact(n - 1));
const count = (w, l) => [...w].filter(c => c === l).length;
const arr = w => [...new Set(w)].reduce((r, l) => r / fact(count(w, l)), fact(w.length));
const zeros = n => { let s = 0; for (let p = 5; p <= n; p *= 5) s += Math.floor(n / p); return s; };
const clock = (h, m) => { const d = Math.abs(h % 12 * 30 + m / 2 - m * 6); return Math.min(d, 360 - d); };
const snail = (H, u, d) => { let h = 0, day = 0; for (;;) { day++; h += u; if (h >= H) return day; h -= d; } };
const digits = n => { let s = 0; for (let i = 1; i <= n; i++) s += String(i).length; return s; };
const bayes = (p, hit, fa) => p * hit / (p * hit + (1 - p) * fa);
const E = (kind, q, a, tol = 0.0005) => ({ kind, lang: 'en', q, a, tol }), B = (kind, q, a, tol = 0.0005) => ({ kind, lang: 'bg', q, a, tol });
export const TASKS = [
  E('speed', 'You drive to a town at 60 km/h and back along the same road at 40 km/h. What is the average speed for the whole trip, in km/h?', 2 * 60 * 40 / 100),
  B('speed', 'Отиваш до един град с 45 км/ч и се връщаш по същия път с 90 км/ч. Каква е средната скорост за цялото пътуване, в км/ч?', 2 * 45 * 90 / 135),
  E('snail', 'A snail is at the bottom of a 14 m well. Each day it climbs 4 m and each night it slides back 3 m. On which day does it get out?', snail(14, 4, 3)),
  B('snail', 'Охлюв е на дъното на кладенец, дълбок 17 м. Всеки ден се изкачва с 5 м, а всяка нощ се плъзга надолу с 3 м. На кой ден ще излезе?', snail(17, 5, 3)),
  E('clock', 'What is the smaller angle, in degrees, between the hour and minute hands of a clock at 4:40?', clock(4, 40)),
  B('clock', 'Колко градуса е по-малкият ъгъл между часовата и минутната стрелка на часовник в 8:25?', clock(8, 25)),
  E('zeros', 'How many zeros are at the end of 130 factorial (130!)?', zeros(130)),
  B('zeros', 'С колко нули завършва числото 230 факториел (230!)?', zeros(230)),
  E('pages', `Numbering all the pages of a book from 1 uses ${digits(250)} digits in total. How many pages does the book have?`, 250),
  B('pages', `За номерирането на всички страници на книга, започвайки от 1, са използвани общо ${digits(410)} цифри. Колко страници има книгата?`, 410),
  E('bayes', '1 in 500 people has a disease. A test detects 95% of the sick and wrongly flags 4% of the healthy. Someone tests positive. What is the probability that they are sick, as a decimal with three places?', bayes(1 / 500, .95, .04), 0.0011),
  B('bayes', '1 на 200 души има дадена болест. Тест открива 90% от болните и погрешно посочва 3% от здравите. Човек има положителен резултат. Каква е вероятността да е болен, като десетично число с три знака?', bayes(1 / 200, .9, .03), 0.0011),
  E('doors', '4 doors, one car. You pick a door. The host does NOT know where the car is, opens one of the other doors at random and it happens to show a goat. You switch to one of the two remaining closed doors at random. Probability of winning, as a decimal?', 1 / 3, 0.004),
  B('doors', '5 врати, зад една има кола. Избираш врата. Водещият ЗНАЕ къде е колата и отваря една от другите врати, зад която няма кола. Сменяш избора си с една от трите останали затворени врати, на случаен принцип. Каква е вероятността да спечелиш, като десетично число?', 4 / 5 / 3, 0.004),
  E('letters', 'How many times does the letter s appear in the word "possessiveness"?', count('possessiveness', 's')),
  B('letters', 'Колко пъти се среща буквата „о“ в думата „високоскоростно“?', count('високоскоростно', 'о')),
  E('percent', 'A price of 250 goes up 30% and then down 30%. What is it now?', 227.5),
  B('percent', 'Цена от 400 се вдига с 25%, после пада с 20%, после се вдига с 10%. Колко е сега?', 440),
  E('arrange', 'How many different arrangements are there of the letters in COFFEE?', arr('COFFEE')),
  B('arrange', 'По колко различни начина могат да се подредят буквите на думата КОКОШКА?', arr('КОКОШКА')),
];
export const SYSTEM = {
  en: 'Solve the task carefully. Write short reasoning in plain text, then a last line exactly like: ANSWER: <number>',
  bg: 'Реши задачата внимателно. Напиши кратко разсъждение на български, а накрая последен ред точно във вида: ANSWER: <число>',
};
export const MAX_TOKENS = 2000;
export const messages = t => [{ role: 'system', content: SYSTEM[t.lang] }, { role: 'user', content: t.q }];
// the last "ANSWER: x"; accepts fractions, percent signs, decimal comma
export function parse(text) {
  const m = [...String(text).matchAll(/ANSWER\s*[:=]\s*[*$\\({\s]*(?:d?frac\{(\d+)\}\{(\d+)\}|(-?\d[\d ,]*(?:\.\d+)?)(?:\s*\/\s*(\d+))?)\s*\\?(%?)/gi)].pop();
  if (!m) return null;
  let v = m[1] ? m[1] / m[2] : Number(m[3].trim().replace(/[ ,](?=\d{3}(?:\D|$))/g, (s, i, all) => (s === ',' && /^-?0,/.test(all) ? '.' : '')).replace(',', '.'));
  if (m[4]) v /= Number(m[4]);
  if (m[5]) v /= 100;
  return Number.isFinite(v) ? v : null;
}
export const right = (t, v) => v != null && Math.abs(v - t.a) <= t.tol;
