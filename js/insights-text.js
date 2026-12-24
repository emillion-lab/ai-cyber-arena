// Plain-language sentences for shared/insights.js, used on the page and in the report.
import { insights, DEFENCE_FOR } from '../shared/insights.js';

const T = {
  bg: {
    head: 'Поуки', how: 'Как работи →',
    name: { RECON: 'проучване', AUTH_PRESSURE: 'натиск върху входа', API_PROBE: 'опипване на API', PRIVILEGE_TEST: 'качване на права', SESSION_ABUSE_TEST: 'открадната сесия', TRANSACTION_ANOMALY: 'преводи от пробити сметки', SOCIAL_ENGINEERING: 'измама на клиенти', PROMPT_INJECTION_TEST: 'манипулиране на AI помощника' },
    def: { WARN_CUSTOMERS: 'предупреждение към клиентите', ISOLATE_ACCOUNT: 'изолиране на сметките', RATE_LIMIT: 'ограничаване на опитите за вход', RESTRICT_API: 'заключване на API', BLOCK_SESSION: 'спиране на сесията', UPDATE_DETECTION_RULE: 'правило за откриване' },
    back: 'От изтеклите пари са върнати {s}, затова сборът по атаки е по-голям от общо откраднатото.',
    money: '{a}: изтекли {s} (успешни опити: {w} от {t}). Защита срещу това: {d}.',
    seen: 'Защитата изобщо е видяла {n} от {m} измамни плащания. Останалите не са стигнали до опашката и обаждане не ги хваща.',
    never_warned: 'Защитникът нито веднъж не предупреди клиентите, а успешните измами са: {n}.',
    never_recalled: 'Изтеклите пари не бяха поискани обратно нито веднъж (рундове със загуба: {n}).',
    no_answer: '{who} остана без отговор (ходове: {n}). В истински проект тук трябва резервно правило, не бездействие.',
    impossible_attack: 'Нападателят избра атака, за която нямаше условия (ходове: {n}). Кодът трябва да му дава само възможните ходове.',
    red: 'Нападателят', blue: 'Защитникът',
  },
  en: {
    head: 'Lessons', how: 'How it works →',
    name: { RECON: 'reconnaissance', AUTH_PRESSURE: 'login pressure', API_PROBE: 'API probing', PRIVILEGE_TEST: 'privilege escalation', SESSION_ABUSE_TEST: 'stolen session', TRANSACTION_ANOMALY: 'payments from hacked accounts', SOCIAL_ENGINEERING: 'customer scams', PROMPT_INJECTION_TEST: 'manipulating the AI assistant' },
    def: { WARN_CUSTOMERS: 'warning the customers', ISOLATE_ACCOUNT: 'isolating accounts', RATE_LIMIT: 'login rate limit', RESTRICT_API: 'locking the API', BLOCK_SESSION: 'ending the session', UPDATE_DETECTION_RULE: 'a detection rule' },
    back: '{s} of the money was got back, so the per-attack sum is higher than the total stolen.',
    money: '{a}: {s} left the bank ({w} of {t} tries worked). Defence against it: {d}.',
    seen: 'The defender ever saw {n} of {m} fraudulent payments. The rest never reached the queue, and no phone call can catch them.',
    never_warned: 'The defender never warned customers, while scams worked {n} times.',
    never_recalled: 'Money left in {n} rounds and was never asked back.',
    no_answer: '{who} gave no answer {n} times. A real project needs a fallback rule here, not inaction.',
    impossible_attack: 'The attacker picked an impossible attack {n} times. Code should offer only possible moves.',
    red: 'The attacker', blue: 'The defender',
  },
};

export const ANCHOR = (attack) => attack.toLowerCase().replace(/_/g, '-');

export function insightLines(view, lang = 'bg') {
  const L = T[lang] || T.en;
  const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);
  const x = insights(view);
  const money = (n) => `${Math.round(n).toLocaleString('de-DE')} €`;
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const lines = x.money.slice(0, 3).map((m) => ({
    text: fill(L.money, { a: cap(L.name[m.attack] || m.attack), s: money(m.stolen), w: m.worked, t: m.tries, d: L.def[DEFENCE_FOR[m.attack]] || '—' }),
    anchor: ANCHOR(m.attack),
  }));
  if (x.recovered) lines.push({ text: fill(L.back, { s: money(x.recovered) }) });
  if (x.fraudMade) lines.push({ text: fill(L.seen, { n: x.fraudShown, m: x.fraudMade }), anchor: 'queue' });
  for (const h of x.habits) lines.push({ text: fill(L[h.code], { n: h.n, who: h.role ? L[h.role] : '' }) });
  return { head: L.head, how: L.how, lines };
}
