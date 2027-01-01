const EMPTY = 'Bitte ausfüllen';
export const MONTHS = ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
export function dateText(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${d}. ${MONTHS[m - 1]} ${y}`;
}
const text = (max, { optional = false, pattern, message } = {}) => (w) => {
  if (typeof w !== 'string') return ['', 'Ungültig'];
  const t = w.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/ {2,}/g, ' ').trim();
  if (!t) return [t, optional ? null : EMPTY];
  if (t.length > max) return [t, `Höchstens ${max} Zeichen`];
  if (/[<>]/.test(t)) return [t, 'Bitte ohne < und >'];
  return [t, pattern && !pattern.test(t) ? message : null];
};
const paragraphs = (max, o) => (w) => {
  if (typeof w !== 'string') return ['', 'Ungültig'];
  const parts = w.split(/[\r\n]+/).map((z) => text(max, { optional: true })(z)).filter(([t]) => t);
  const t = parts.map(([z]) => z).join('\n\n');
  return [t, parts.find(([, m]) => m)?.[1] ?? (t.length > max ? `Höchstens ${max} Zeichen` : !t && !o?.optional ? EMPTY : null)];
};
const yesNo = (w) => [w === true, typeof w === 'boolean' ? null : 'Ungültig'];
const published = (w) => {
  if (typeof w !== 'string' || !/^(19|20)\d\d-/.test(w)) return ['', 'Bitte das Jahr vierstellig eingeben'];
  const day = w.length === 7 ? `${w}-01` : w;
  const valid = /^\d{4}-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day);
  return [w, valid ? null : 'Diesen Tag gibt es nicht'];
};
const number = (max, { integer = false, signed = false } = {}) => (w) => {
  if (typeof w !== 'number' || !Number.isFinite(w) || w === 0 || (w < 0 && !signed)) return [w, 'Bitte eine Zahl eingeben'];
  if (Math.abs(w) > max) return [w, `Höchstens ${max}`];
  if (integer && !Number.isInteger(w)) return [w, 'Bitte eine ganze Zahl eingeben'];
  return [Math.round(w * 100) / 100, null];
};
const time = (w) => {
  if (!w) return ['', 'Uhrzeit fehlt'];
  if (typeof w !== 'string') return ['', 'Uhrzeit ungültig'];
  return [w, /^([01]\d|2[0-3]):[0-5]\d$/.test(w) ? null : 'Uhrzeit ungültig'];
};
const date = (w) => {
  if (!w) return ['', 'Datum fehlt'];
  if (typeof w !== 'string') return ['', 'Datum ungültig'];
  const valid = /^20\d\d-\d\d-\d\d$/.test(w) && !Number.isNaN(Date.parse(w)) && new Date(w).toISOString().startsWith(w);
  return [w, valid ? null : 'Datum ungültig'];
};
const list = (min, max, entry) => ({ min, max, entry });
export const FILES = {
  image: { folder: 'assets/images/presse', extension: 'jpg', signature: [0xff, 0xd8, 0xff], message: 'Bitte ein Bild als JPG oder PNG wählen' },
  pdf: { folder: 'assets/dokumente/presse', extension: 'pdf', signature: [0x25, 0x50, 0x44, 0x46, 0x2d], message: 'Bitte eine PDF-Datei wählen' },
};
const MAX_MB = 5;
export const tooLarge = (size) => size > MAX_MB * 1024 * 1024 ? `Die Datei ist größer als ${MAX_MB} MB` : null;
export function fileError(kind, bytes) {
  if (!FILES[kind].signature.every((b, i) => bytes[i] === b)) return FILES[kind].message;
  return tooLarge(bytes.length);
}
export const allFiles = (existing, picked) =>
  Object.fromEntries(Object.keys(FILES).map((kind) => [kind, [...existing[kind], ...Object.keys(picked?.[kind] ?? {})]]));
const fileName = (kind) => text(80, { optional: true, pattern: new RegExp(`^[a-z0-9][a-z0-9-]*\\.${FILES[kind].extension}$`), message: 'Ungültig' });
const WEEK = ['MO', 'DI', 'MI', 'DO', 'FR', 'SA', 'SO'];
const SLOT = { date, from: time, to: time };
export const SECTIONS = {
  dates: {
    title: 'Termine',
    schema: { session: list(0, 60, { date, from: time }), practitioner: list(0, 12, SLOT), self_help: list(0, 20, SLOT) },
    rules: (d, report, { previous, modules, today }) => {
      if (d.practitioner.length && d.practitioner.length !== modules) report('practitioner', `Es müssen ${modules} Module sein`);
      for (const [name, dates] of Object.entries(d)) {
        const known = new Set(previous[name].map((t) => t.date));
        dates.forEach((t, i) => {
          if (t.date < today && !known.has(t.date)) report(`${name}.${i}.date`, 'Datum liegt in der Vergangenheit');
          if (Number(t.date.slice(0, 4)) > Number(today.slice(0, 4)) + 3) report(`${name}.${i}.date`, 'Bitte das Jahr prüfen');
          checkEnd(t, `${name}.${i}`, report);
        });
      }
      d.session.forEach((t, i, all) => {
        if (t.date === today && !previous.session.some((x) => x.date === today)) report(`session.${i}.date`, 'Frühestens morgen');
        if (all.findIndex((x) => x.date === t.date && x.from === t.from) < i) report(`session.${i}.from`, 'Termin doppelt');
      });
      d.practitioner.forEach((t, i, all) => {
        if (i && t.date <= all[i - 1].date) report(`practitioner.${i}.date`, `Muss nach Modul ${i} liegen`);
      });
      d.self_help.forEach((t, i, all) => {
        if (all.findIndex((x) => x.date === t.date) < i) report(`self_help.${i}.date`, 'Datum doppelt');
      });
    },
  },
  prices: {
    title: 'Preise',
    schema: {
      session: { price: number(10000), duration: number(600, { integer: true }), note: text(200, { optional: true }) },
      practitioner: { price: number(10000), deposit: number(10000), includes: text(200, { optional: true }) },
      self_help: { price: number(10000), hours: number(24, { integer: true }), includes: text(200, { optional: true }), payment: text(200, { optional: true }) },
    },
    rules: (d, report) => {
      if (d.practitioner.deposit > d.practitioner.price) report('practitioner.deposit', 'Anzahlung ist höher als der Preis');
    },
  },
  contact: {
    title: 'Kontakt und Zeiten',
    schema: {
      phone: text(40, { pattern: /^[0-9+][0-9 ()/-]{5,}$/, message: 'Bitte eine Telefonnummer eingeben' }),
      email: text(200, { pattern: /^[^\s@"'?&]+@[^\s@"'?&]+\.[^\s@"'?&]+$/, message: 'Bitte eine E-Mail-Adresse eingeben' }),
      hours: list(1, 7, {
        days: text(5, { pattern: /^(MO|DI|MI|DO|FR|SA|SO)(-(MO|DI|MI|DO|FR|SA|SO))?$/, message: 'Zum Beispiel MO-FR oder SA' }),
        from: time, to: time, note: text(200, { optional: true }),
      }),
      locations: list(1, 10, {
        name: text(100),
        address: text(150, { pattern: /^\d{4} [^,]+, \S.*$/, message: 'Zum Beispiel 1230 Wien, Ketzergasse 473' }),
        directions: text(200, { optional: true }),
      }),
    },
    rules: (d, report) => d.hours.forEach((z, i) => {
      const [from, to = from] = z.days.split('-').map((t) => WEEK.indexOf(t));
      if (to < from) report(`hours.${i}.days`, 'Zum Beispiel MO-FR oder SA');
      checkEnd(z, `hours.${i}`, report);
    }),
  },
  testimonials: {
    title: 'Kundenstimmen',
    schema: {
      sessions: list(0, 50, { author: text(120), text: paragraphs(4000), reply: text(1000, { optional: true }) }),
      groups: list(0, 10, { title: text(100), question: text(200), quotes: list(0, 50, text(1000)) }),
    },
    rules: (d, report, { previous }) => {
      const fixed = (x) => JSON.stringify(x.groups.map((g) => [g.title, g.question]));
      if (fixed(d) !== fixed(previous)) report('groups', 'Ungültig');
    },
  },
  press: {
    title: 'Presse',
    schema: {
      articles: list(0, 100, {
        date: published, medium: text(100), title: text(200), text: text(500), author: text(100, { optional: true }),
        label: text(100, { optional: true }), image: fileName('image'), show_image: yesNo, pdf: fileName('pdf'), show_pdf: yesNo,
      }),
    },
    rules: (d, report, { today, files }) => d.articles.forEach((a, i) => {
      if (a.date > today.slice(0, a.date.length)) report(`articles.${i}.date`, 'Datum liegt in der Zukunft');
      for (const kind of Object.keys(FILES)) if (a[kind] && !files[kind].includes(a[kind])) report(`articles.${i}.${kind}`, 'Bitte die Datei noch einmal auswählen');
    }),
    order: (d) => ({ articles: [...d.articles].sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0) }),
  },
  contents: {
    title: 'Workshop-Inhalte',
    schema: { practitioner: list(1, 12, list(1, 30, text(250))), self_help: list(1, 30, text(250)) },
    rules: (d, report, { previous }) => { if (d.practitioner.length !== previous.practitioner.length) report('practitioner', 'Ungültig'); },
  },
};
function checkEnd(t, path, report) {
  if (t.from && t.to && t.to <= t.from) report(`${path}.to`, 'Ende liegt vor dem Beginn');
}
export const todayInVienna = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Vienna' }).format(new Date());
function read(schema, w, path, report) {
  if (typeof schema === 'function') {
    const [value, message] = schema(w);
    if (message) report(path, message);
    return value;
  }
  if (schema.entry) {
    if (!Array.isArray(w)) { report(path, 'Ungültig'); return []; }
    if (w.length < schema.min) report(path, schema.min === 1 ? EMPTY : `Mindestens ${schema.min}`);
    if (w.length > schema.max) { report(path, `Höchstens ${schema.max}`); return []; }
    return w.map((e, i) => read(schema.entry, e, `${path}.${i}`, report));
  }
  if (!w || typeof w !== 'object' || Array.isArray(w)) { report(path, 'Ungültig'); w = {}; }
  for (const name of Object.keys(w)) if (!Object.hasOwn(schema, name)) report(path, 'Unbekanntes Feld');
  return Object.fromEntries(Object.entries(schema).map(([name, a]) =>
    [name, read(a, Object.hasOwn(w, name) ? w[name] : undefined, path ? `${path}.${name}` : name, report)]));
}
const CERTIFICATE = { date, modules: list(0, 12, date), names: list(1, 50, text(80)) };
export function validateCertificate({ course, ...details }) {
  const errors = {};
  const report = (path, message) => {
    const [field, i] = path.split('.');
    if (field === 'names') errors.names ??= i ? `„${details.names[i]}“: ${message}` : message;
    else errors[path] ??= message;
  };
  const value = read(CERTIFICATE, details, '', report);
  value.modules.forEach((d, i, all) => { if (i && d && d <= all[i - 1]) report(`modules.${i}`, `Muss nach Modul ${i} liegen`); });
  return { value: { course, ...value }, errors };
}
export const toCents = (amount) => Math.round(amount * 100);
export const totalCents = ({ price, items }) => [price, ...items.map((e) => e.amount)].reduce((s, n) => s + (typeof n === 'number' ? toCents(n) : 0), 0);
const LETTER = {
  customer: text(80), salutation: text(80, { optional: true }), address: list(0, 4, text(80)), date, price: number(10000),
  number: text(20, { pattern: /^[A-Za-z0-9][A-Za-z0-9 /.-]*$/, message: 'Nur Buchstaben, Ziffern und Bindestrich' }),
};
export const MAX_ITEMS = 5;
const ITEMS = list(0, MAX_ITEMS, { title: text(70), note: text(70, { optional: true }), amount: number(10000, { signed: true }) });
const offerFields = (offer) => (offer === 'other' ? { title: text(70), period: text(100, { optional: true }) } : { period: text(100) });
export function validateLetter({ kind, offer, now, due, restDue, payments, items = [], ...details }, { today } = { today: todayInVienna() }) {
  const errors = {};
  const report = (path, message) => { errors[path] ??= message; };
  const value = { kind, offer, payments: [], ...read({ ...LETTER, ...offerFields(offer) }, details, '', report), items: read(ITEMS, items, 'items', report) };
  const total = totalCents(value);
  const priced = !Object.keys(errors).some((n) => n === 'price' || n.startsWith('items.'));
  if (priced && total <= 0) report(`items.${value.items.length - 1}.amount`, 'Der Gesamtbetrag muss über 0 liegen');
  if (kind === 'confirmation') {
    Object.assign(value, read({ now: number(10000), due: date }, { now, due }, '', report));
    if (priced && total > 0 && toCents(value.now) > total) report('now', 'Ist höher als der Gesamtbetrag');
    if (toCents(value.now) < total) {
      value.restDue = read(date, restDue, 'restDue', report);
      if (value.restDue && value.restDue < value.due) report('restDue', 'Liegt vor der ersten Zahlung');
    }
  } else {
    value.payments = read(list(0, 10, { amount: number(10000), date }), payments, 'payments', report);
    value.payments.forEach((p, i) => { if (p.date > today) report(`payments.${i}.date`, 'Datum liegt in der Zukunft'); });
    const paid = value.payments.reduce((s, p) => s + (toCents(p.amount) || 0), 0);
    if (priced && total > 0 && paid > total) report(`payments.${value.payments.length - 1}.amount`, 'Zusammen mehr als der Gesamtbetrag');
    if (paid < total) value.due = read(date, due, 'due', report);
  }
  return { value, errors };
}
export const toNumber = (raw, signed = false) => {
  const t = raw.trim().replace(',', '.').replace(signed ? /^[-–−] ?/ : /^$/, '-');
  return (signed ? /^-?\d+(\.\d{1,2})?$/ : /^\d+(\.\d{1,2})?$/).test(t) ? Number(t) : raw;
};
export function validate(section, data, context) {
  const errors = {};
  const report = (path, message) => { errors[path || 'all'] ??= message; };
  const b = SECTIONS[section];
  const value = read(b.schema, data, '', report);
  b.rules(value, report, { today: todayInVienna(), ...context });
  return { value: b.order && !Object.keys(errors).length ? b.order(value) : value, errors };
}
