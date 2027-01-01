import { MAX_ITEMS, SECTIONS, MONTHS, allFiles, validate, validateCertificate, validateLetter, toCents, totalCents, toNumber, dateText, todayInVienna } from './validation.js';
import * as github from './github.js';
import { prepare } from './files.js';
import * as certificate from './certificate.js';
import * as letter from './letter.js';
import { deriveKey, open, rememberedKey, rememberKey, forgetKey } from './vault.js';
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const STATUS = { running: 'wird veröffentlicht', online: 'veröffentlicht', failed: 'nicht veröffentlicht, bitte der Webseiten-Betreuung Bescheid geben' };
const MESSAGES = {
  github: 'Der Zugang funktioniert nicht. Bitte der Webseiten-Betreuung Bescheid geben.',
  failure: 'Das hat nicht geklappt. Bitte in ein paar Minuten noch einmal versuchen.',
  network: 'Keine Verbindung. Bitte Internet prüfen und noch einmal versuchen.',
  stale: 'Die Angaben wurden inzwischen woanders geändert. Bitte neu laden und die Änderung noch einmal eintragen.',
};
const online = {};
const draft = {};
let access;
let repoInfo = { modules: 0, cancellation: [], materials: { ok: true, list: [] }, files: { image: [], pdf: [] } };
const picked = { image: {}, pdf: {} };
const expanded = new Set();
let history = [];
let errors = {};
const copy = (x) => JSON.parse(JSON.stringify(x));
function h(tag, attr = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attr)) {
    if (value === false || value == null) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name === 'value') el.value = value;
    else if (name === 'checked') el.checked = value;
    else el.setAttribute(name, value === true ? '' : value);
  }
  el.append(...children.flat().filter((k) => k != null && k !== false));
  return el;
}
function download(content, name) {
  const url = URL.createObjectURL(new Blob([content], { type: 'application/pdf' }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
function arrow() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = '<path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg;
}
const euro = (n) => '€\u00a0' + (Number.isInteger(n) ? `${n.toLocaleString('de-DE')},-` : n.toLocaleString('de-DE', { minimumFractionDigits: 2 }));
const shortTime = (t) => t.replace(':', '.').replace(/^0/, '').replace(/\.00$/, '');
function longDate(iso, withWeekday = true) {
  const [y, m, d] = iso.split('-').map(Number);
  return withWeekday ? `${WEEKDAYS[new Date(y, m - 1, d).getDay()]}, ${dateText(iso)}` : dateText(iso);
}
const slotText = (t) => `${longDate(t.date)}, ${shortTime(t.from)}${t.to ? ` bis ${shortTime(t.to)}` : ''} Uhr`;
const hoursText = (z) => `${z.days} ${shortTime(z.from)} bis ${shortTime(z.to)} Uhr`;
const isUpcoming = (t) => t.date > todayInVienna();
const isPast = (t) => t.date < todayInVienna();
const withIds = (list, prefix = 'e') => list.map((e, i) => ({ ...e, id: `${prefix}${i}` }));
const remaining = (list) => list.filter((e) => !e.removed);
function toStored(section, name, list) {
  const fields = Object.keys(SECTIONS[section].schema[name].entry);
  return remaining(list).map((e) => Object.fromEntries(fields.map((f) => [f, e[f]])));
}
function field(obj, name, path, label, o = {}) {
  const message = messageFor(path, o.items);
  const update = (e) => {
    const raw = e.target.value;
    obj[name] = o.number ? toNumber(raw, o.signed) : raw;
    if (e.target.hasAttribute('aria-invalid')) {
      for (const n of Object.keys(errors)) if (n === path || (o.items && n.startsWith(`${path}.`))) delete errors[n];
      e.target.removeAttribute('aria-invalid');
      e.target.closest('.field').querySelector('.error')?.remove();
    }
    updateBar();
  };
  const attr = { 'data-path': path, 'aria-invalid': message ? 'true' : null, oninput: update, onchange: o.afterChange || null };
  const input = o.options ? h('select', attr, o.options.map(([w, t]) => h('option', { value: w }, t)))
    : o.rows ? h('textarea', { ...attr, rows: o.rows })
      : h('input', { ...attr, type: o.type || 'text', inputmode: o.number || (o.numericKeys ? 'numeric' : null) });
  input.value = o.number && typeof obj[name] === 'number' ? String(obj[name]).replace('.', ',') : obj[name];
  return h('label', { class: `field${o.className ? ` ${o.className}` : ''}` },
    h('span', {}, label, o.optional ? h('i', {}, ' (optional)') : null),
    h('span', { class: 'field__input' }, o.prefix ? h('span', {}, o.prefix) : null, input, o.suffix ? h('span', {}, o.suffix) : null),
    message && !o.hideMessage ? h('span', { class: 'error' }, message) : null,
    o.help ? h('span', { class: 'help' }, o.help) : null);
}
function messageFor(path, items) {
  if (errors[path] || !items) return errors[path];
  const n = Object.keys(errors).find((o) => o.startsWith(`${path}.`));
  return n && `Punkt ${Number(n.slice(path.length + 1)) + 1}: ${errors[n]}`;
}
function checkbox(obj, name, path, label) {
  return h('div', { class: 'field' },
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: obj[name], 'data-path': path, 'aria-invalid': errors[path] ? 'true' : null,
        onchange: (e) => { obj[name] = e.target.checked; delete errors[path]; render(); } }),
      h('span', {}, label)),
    errors[path] ? h('span', { class: 'error' }, errors[path]) : null);
}
const group = (title, ...content) => h('section', { class: 'group' }, h('h2', {}, title), ...content);
const button = (text, onclick, className = 'button--quiet button--small') => h('button', { type: 'button', class: `button ${className}`, onclick }, text);
function removeEntry(list, i) { list.splice(i, 1); errors = {}; render(); }
function addEntry(list, path, entry, atTop = false) {
  const e = { ...entry, id: crypto.randomUUID() };
  if (atTop) { list.unshift(e); errors = {}; } else list.push(e);
  expanded.add(e.id);
  render();
  const newPath = `${path}.${remaining(list).indexOf(e)}`;
  const target = page.querySelector(`[data-path="${newPath}"], [data-path^="${newPath}."]`);
  target?.scrollIntoView({ block: 'center' });
  target?.focus({ preventScroll: true });
}
function entryList(list, listPath, { summary, form, sortable = true, min = 0 }) {
  const present = remaining(list);
  const swap = (a, b) => { const x = list.indexOf(a), y = list.indexOf(b); [list[x], list[y]] = [b, a]; errors = {}; render(); };
  return h('ul', { class: 'entries' }, list.map((e) => {
    const [title, sub] = summary(e);
    if (e.removed) {
      return h('li', { class: 'removed' }, h('span', {}, title || sub), button('Wiederherstellen', () => { delete e.removed; errors = {}; render(); }));
    }
    const i = present.indexOf(e);
    const path = `${listPath}.${i}`;
    if (Object.keys(errors).some((o) => o === path || o.startsWith(`${path}.`))) expanded.add(e.id);
    return h('li', {}, h('details', {
      open: expanded.has(e.id),
      ontoggle: (ev) => {
        if (!ev.target.open) return expanded.delete(e.id);
        expanded.add(e.id);
        ev.target.querySelectorAll('img[data-name]').forEach(loadImage);
      },
    },
    h('summary', {}, h('span', {}, title ? h('b', {}, title) : null, h('span', {}, sub)), arrow()),
    h('div', { class: 'content' }, form(e, path),
      h('div', { class: 'buttons' },
        sortable && i > 0 ? button('Nach oben', () => swap(e, present[i - 1])) : null,
        sortable && i < present.length - 1 ? button('Nach unten', () => swap(e, present[i + 1])) : null,
        present.length > min ? button('Löschen', () => {
          if (e.isNew) list.splice(list.indexOf(e), 1); else e.removed = true;
          expanded.delete(e.id);
          errors = {};
          render();
        }) : null))));
  }));
}
const complete = (e, name, pattern, fix) => () => {
  const t = e[name].trim();
  if (t && !pattern.test(t)) { e[name] = fix(t); render(); }
};
const quote = (e) => complete(e, 'text', /^[„"“]/, (t) => `„${t}“`);
const consent = (e, path) => e.isNew ? checkbox(e, 'consent', `${path}.consent`, 'Die Person ist mit der Veröffentlichung einverstanden') : null;
const pressDate = (a) => `${a.day ? `${a.day}. ` : ''}${MONTHS[a.month - 1]} ${a.year}`;
const dateChanged = (path) => { delete errors[`${path}.date`]; render(); };
const twoDigits = (n) => String(n).padStart(2, '0');
const previewUrls = {};
async function loadImage(img) {
  const name = img.dataset.name;
  if (!previewUrls[name]) {
    const content = picked.image[name]?.content ?? (repoInfo.files.image.includes(name) ? (await github.pressFile(access, 'image', name)).content : null);
    if (!content) return img.remove();
    previewUrls[name] ??= URL.createObjectURL(new Blob([content], { type: 'image/jpeg' }));
  }
  img.src = previewUrls[name];
}
function fileField(a, kind, entryPath, label, types) {
  const path = `${entryPath}.${kind}`;
  const pick = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.disabled = true;
    const r = await prepare(kind, file, a.medium);
    if (r.message) errors[path] = r.message;
    else {
      delete errors[path];
      picked[kind][r.name] = r;
      Object.assign(a, { [kind]: r.name, [`show_${kind}`]: true, newFile: true });
    }
    render();
  };
  const name = a[kind];
  return h('div', { class: 'file' },
    h('h3', {}, label),
    name ? checkbox(a, `show_${kind}`, `${entryPath}.show_${kind}`, 'Auf der Webseite zeigen') : null,
    name && kind === 'image' ? h('img', { 'data-name': name, alt: '' }) : null,
    name ? h('p', { class: 'quiet small' }, picked[kind][name]?.original ?? name) : null,
    h('label', { class: 'button button--quiet button--small start' }, name ? 'Andere Datei wählen' : 'Datei wählen',
      h('input', { type: 'file', accept: types, onchange: pick, 'data-path': path, 'aria-invalid': errors[path] ? 'true' : null })),
    errors[path] ? h('span', { class: 'error' }, errors[path]) : null);
}
const fileText = (a, kind) => a[kind] ? `${picked[kind][a[kind]]?.original ?? a[kind]}${a[`show_${kind}`] ? '' : ' (nicht auf der Webseite)'}` : '';
function slotFields(t, path, title, onDelete) {
  const help = t.date ? longDate(t.date) + (isPast(t) ? ', vorbei' : '') : null;
  return h('div', { class: 'slot' },
    field(t, 'date', `${path}.date`, title, { type: 'date', help, afterChange: render }),
    field(t, 'from', `${path}.from`, 'to' in t ? 'von' : 'Beginn', { type: 'time' }),
    'to' in t ? field(t, 'to', `${path}.to`, 'bis', { type: 'time' }) : '',
    onDelete ? button('Löschen', onDelete, 'button--quiet button--small start') : null);
}
const lines = (t) => t.split('\n').map((z) => z.trim()).filter(Boolean);
export const VIEWS = {
  dates: {
    page: 'workshops/',
    toForm: (d) => ({
      session: withIds(d.session.filter(isUpcoming)),
      onRequest: !d.practitioner.length,
      practitioner: d.practitioner.length ? copy(d.practitioner) : Array.from({ length: repoInfo.modules }, () => ({ date: '', from: '09:30', to: '17:30' })),
      self_help: withIds(d.self_help),
    }),
    toData: (f) => ({
      session: toStored('dates', 'session', f.session),
      practitioner: f.onRequest ? [] : f.practitioner,
      self_help: toStored('dates', 'self_help', f.self_help),
    }),
    summary: (d) => {
      const s = d.self_help.filter((t) => !isPast(t)).map((t) => t.date).sort();
      const p = d.practitioner[0];
      const e = d.session.filter(isUpcoming).length;
      return [
        `Einzelsitzung: ${e ? `${e} ${e === 1 ? 'Termin' : 'Termine'}` : 'Termin auf Anfrage'}`,
        p && p.date > todayInVienna() ? `Practitioner ab ${longDate(p.date, false)}` : 'Practitioner: Termin auf Anfrage',
        `Selbsthilfe: ${s.length ? s.map((t) => longDate(t, false)).join(', ') : 'Termin auf Anfrage'}`,
      ];
    },
    form: (f) => [
      group('Einzelsitzung',
        f.session.length ? null : h('p', { class: 'quiet' }, 'Termin auf Anfrage'),
        f.session.map((t, i) => slotFields(t, `session.${i}`, 'Datum', () => removeEntry(f.session, i))),
        h('div', { class: 'buttons' }, button('Termin hinzufügen', () => addEntry(f.session, 'session', { date: f.session.at(-1)?.date ?? '', from: '' })))),
      group('Practitioner Ausbildung',
        h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: f.onRequest, 'data-path': 'onRequest', onchange: (e) => { f.onRequest = e.target.checked; errors = {}; render(); } }),
          h('span', {}, 'Termin auf Anfrage')),
        f.onRequest ? null : f.practitioner.map((t, i) => slotFields(t, `practitioner.${i}`, `Modul ${i + 1}`))),
      group('Workshop Selbsthilfe',
        f.self_help.length ? null : h('p', { class: 'quiet' }, 'Termin auf Anfrage'),
        f.self_help.map((t, i) => slotFields(t, `self_help.${i}`, 'Datum', () => removeEntry(f.self_help, i))),
        h('div', { class: 'buttons' }, button('Termin hinzufügen', () => addEntry(f.self_help, 'self_help', { date: '', from: '14:00', to: '18:00' })))),
    ],
    values: (f) => [
      ...f.session.map((t) => ({ id: `session-${t.id}`, name: 'Einzelsitzung', fields: [['', slotText(t)]] })),
      ...(f.onRequest
        ? [{ id: 'p', name: 'Practitioner', fields: [['', 'Termin auf Anfrage']] }]
        : f.practitioner.map((t, i) => ({ id: `p${i}`, name: `Practitioner, Modul ${i + 1}`, fields: [['', slotText(t)]] }))),
      ...f.self_help.map((t) => ({ id: t.id, name: 'Selbsthilfe', fields: [['', slotText(t)]] })),
    ],
  },
  prices: {
    page: 'kontakt/', toForm: copy, toData: copy,
    summary: (d) => [`Einzelsitzung ${euro(d.session.price)}`, `Practitioner ${euro(d.practitioner.price)}`, `Selbsthilfe ${euro(d.self_help.price)}`],
    form: ({ session: e, practitioner: p, self_help: s }) => [
      group('Einzelsitzung',
        h('div', { class: 'row' },
          field(e, 'price', 'session.price', 'Preis', { number: 'decimal', prefix: '€' }),
          field(e, 'duration', 'session.duration', 'Dauer', { number: 'numeric', suffix: 'min' })),
        field(e, 'note', 'session.note', 'Hinweis', { optional: true })),
      group('Practitioner Ausbildung',
        h('div', { class: 'row' },
          field(p, 'price', 'practitioner.price', 'Preis', { number: 'decimal', prefix: '€' }),
          field(p, 'deposit', 'practitioner.deposit', 'Anzahlung', { number: 'decimal', prefix: '€' })),
        field(p, 'includes', 'practitioner.includes', 'Inklusive', { optional: true }),
        repoInfo.cancellation.length ? h('div', { class: 'quiet small' }, h('p', {}, 'Stornobedingungen (ändert die Webseiten-Betreuung)'), repoInfo.cancellation.map((z) => h('p', {}, z))) : null),
      group('Workshop Selbsthilfe',
        h('div', { class: 'row' },
          field(s, 'price', 'self_help.price', 'Preis', { number: 'decimal', prefix: '€' }),
          field(s, 'hours', 'self_help.hours', 'Dauer', { number: 'numeric', suffix: 'Stunden' })),
        field(s, 'includes', 'self_help.includes', 'Inklusive', { optional: true }),
        field(s, 'payment', 'self_help.payment', 'Bezahlung', { optional: true })),
    ],
    values: ({ session: e, practitioner: p, self_help: s }) => [
      { id: 'e', name: 'Einzelsitzung', fields: [['Preis', euro(e.price)], ['Dauer', `${e.duration} min`], ['Hinweis', e.note]] },
      { id: 'p', name: 'Practitioner', fields: [['Preis', euro(p.price)], ['Anzahlung', euro(p.deposit)], ['Inklusive', p.includes]] },
      { id: 's', name: 'Selbsthilfe', fields: [['Preis', euro(s.price)], ['Dauer', `${s.hours} Stunden`], ['Inklusive', s.includes], ['Bezahlung', s.payment]] },
    ],
  },
  contact: {
    page: 'kontakt/',
    toForm: (d) => ({ ...copy(d), hours: withIds(d.hours), locations: withIds(d.locations, 'o') }),
    toData: (f) => ({ ...f, hours: toStored('contact', 'hours', f.hours), locations: toStored('contact', 'locations', f.locations) }),
    summary: (d) => [d.phone, d.email, ...d.hours.map(hoursText)],
    form: (f, previous) => [
      group('Kontakt',
        field(f, 'phone', 'phone', 'Telefon', { type: 'tel' }),
        field(f, 'email', 'email', 'E-Mail', {
          type: 'email', afterChange: render,
          help: f.email !== previous.email ? 'Workshop-Anfragen gehen weiter an die bisherige Adresse, bis die Webseiten-Betreuung das umstellt.' : null,
        })),
      group('Zeiten',
        f.hours.map((z, i) => h('div', { class: 'slot' },
          field(z, 'days', `hours.${i}.days`, 'Tage'),
          field(z, 'from', `hours.${i}.from`, 'von', { type: 'time' }),
          field(z, 'to', `hours.${i}.to`, 'bis', { type: 'time' }),
          field(z, 'note', `hours.${i}.note`, 'Zusatz', { optional: true, className: 'full' }),
          f.hours.length > 1 ? button('Löschen', () => removeEntry(f.hours, i), 'button--quiet button--small start') : null)),
        h('div', { class: 'buttons' }, button('Zeit hinzufügen', () => addEntry(f.hours, 'hours', { days: '', from: '', to: '', note: '' })))),
      group('Praxen',
        h('p', { class: 'quiet' }, 'Die oberste Praxis steht auch in der Fußzeile, im Impressum und bei den Workshops.'),
        entryList(f.locations, 'locations', {
          min: 1,
          summary: (o) => [o.name || 'Neue Praxis', o.address],
          form: (o, path) => [
            field(o, 'name', `${path}.name`, 'Name'),
            field(o, 'address', `${path}.address`, 'Adresse', { help: 'Zum Beispiel: 1230 Wien, Ketzergasse 473' }),
            field(o, 'directions', `${path}.directions`, 'Anfahrt', { optional: true })],
        }),
        remaining(f.locations).length < SECTIONS.contact.schema.locations.max
          ? h('div', { class: 'buttons' }, button('Praxis hinzufügen', () => addEntry(f.locations, 'locations', { name: '', address: '', directions: '', isNew: true }))) : null),
    ],
    values: (f) => [
      { id: 'k', name: '', fields: [['Telefon', f.phone], ['E-Mail', f.email]] },
      ...f.hours.map((z) => ({ id: z.id, name: 'Zeiten', fields: [['', hoursText(z) + (z.note ? `, ${z.note}` : '')]] })),
      ...remaining(f.locations).map((o) => ({ id: o.id, name: o.name, fields: [['Name', o.name], ['Adresse', o.address], ['Anfahrt', o.directions]] })),
    ],
  },
  testimonials: {
    page: 'ueber-mich/#kundenstimmen',
    toForm: (d) => ({
      sessions: withIds(d.sessions),
      groups: d.groups.map((g, n) => ({ ...g, quotes: withIds(g.quotes.map((text) => ({ text })), `g${n}-`) })),
    }),
    toData: (f) => ({
      sessions: toStored('testimonials', 'sessions', f.sessions),
      groups: f.groups.map((g) => ({ ...g, quotes: remaining(g.quotes).map((e) => e.text) })),
    }),
    summary: (d) => [`Einzelsitzungen: ${d.sessions.length}`, ...d.groups.map((g) => `${g.title}: ${g.quotes.length}`)],
    form: (f) => [
      group('Einzelsitzungen',
        entryList(f.sessions, 'sessions', {
          summary: (e) => [e.author || 'Neue Kundenstimme', e.text],
          form: (e, path) => [
            field(e, 'author', `${path}.author`, 'Von', { help: 'Zum Beispiel: Autorin, 70 Jahre' }),
            field(e, 'text', `${path}.text`, 'Text', { rows: 6, afterChange: quote(e) }),
            field(e, 'reply', `${path}.reply`, 'Deine Antwort', { rows: 2, optional: true, afterChange: complete(e, 'reply', /^Antwort/i, (t) => `Antwort: ${t}`) }),
            consent(e, path)],
        }),
        h('div', { class: 'buttons' }, button('Kundenstimme hinzufügen', () => addEntry(f.sessions, 'sessions', { author: '', text: '', reply: '', isNew: true, consent: false })))),
      ...f.groups.map((g, n) => group(g.title,
        h('p', { class: 'quiet' }, `Feedbacks auf die Frage „${g.question}“`),
        entryList(g.quotes, `groups.${n}.quotes`, {
          summary: (e) => ['', e.text || 'Neues Feedback'],
          form: (e, path) => [field(e, 'text', path, 'Text', { rows: 3, afterChange: quote(e) }), consent(e, path)],
        }),
        h('div', { class: 'buttons' }, button('Feedback hinzufügen', () => addEntry(g.quotes, `groups.${n}.quotes`, { text: '', isNew: true, consent: false }))))),
    ],
    localChecks: (f) => {
      const found = {};
      const checkConsent = (list, path) => remaining(list).forEach((e, i) => { if (e.isNew && !e.consent) found[`${path}.${i}.consent`] = 'Ohne Zustimmung nicht möglich'; });
      checkConsent(f.sessions, 'sessions');
      f.groups.forEach((g, n) => checkConsent(g.quotes, `groups.${n}.quotes`));
      return found;
    },
    values: (f) => [
      ...remaining(f.sessions).map((e) => ({ id: e.id, name: e.author, fields: [['Von', e.author], ['Text', e.text], ['Antwort', e.reply.replace('Antwort: ', '')]] })),
      ...f.groups.flatMap((g) => remaining(g.quotes).map((e) => ({ id: e.id, name: g.title, fields: [['', e.text]] }))),
    ],
  },
  press: {
    page: 'presse/',
    toForm: (d) => ({
      articles: withIds(d.articles).map(({ date, ...a }) => {
        const [year, month, day = ''] = date.split('-');
        return { ...a, year, month: String(Number(month)), day: day && String(Number(day)) };
      }),
    }),
    toData: (f) => ({
      articles: toStored('press', 'articles', f.articles.map((a) => ({
        ...a, date: `${a.year.trim()}-${twoDigits(a.month)}${a.day ? `-${twoDigits(a.day)}` : ''}`,
      }))),
    }),
    summary: (d) => [`${d.articles.length} Artikel`],
    form: (f) => [group('Artikel',
      h('p', { class: 'quiet' }, 'Der neueste steht auf der Webseite oben.'),
      h('div', { class: 'buttons' }, button('Artikel hinzufügen', () => {
        const [year, month] = todayInVienna().split('-');
        addEntry(f.articles, 'articles', {
          year, month: String(Number(month)), day: '', medium: '', title: '', text: '', author: '', label: '',
          image: '', show_image: false, pdf: '', show_pdf: false, isNew: true, rights: false,
        }, true);
      })),
      entryList(f.articles, 'articles', {
        sortable: false,
        summary: (a) => [a.title || 'Neuer Artikel', [a.medium, pressDate(a)].filter(Boolean).join(', ')],
        form: (a, path) => [
          field(a, 'medium', `${path}.medium`, 'Medium'),
          h('div', { class: 'field' }, h('span', {}, 'Erschienen'),
            h('div', { class: 'date' },
              field(a, 'day', `${path}.day`, 'Tag', { afterChange: () => dateChanged(path), options: [['', '–'], ...Array.from({ length: 31 }, (_, i) => [String(i + 1), String(i + 1)])] }),
              field(a, 'month', `${path}.month`, 'Monat', { afterChange: () => dateChanged(path), options: MONTHS.map((m, i) => [String(i + 1), m]) }),
              field(a, 'year', `${path}.date`, 'Jahr', { numericKeys: true, hideMessage: true, afterChange: render })),
            errors[`${path}.date`] ? h('span', { class: 'error' }, errors[`${path}.date`]) : null),
          field(a, 'title', `${path}.title`, 'Titel'),
          field(a, 'text', `${path}.text`, 'Untertitel', { rows: 2 }),
          field(a, 'author', `${path}.author`, 'Geschrieben von', { optional: true }),
          field(a, 'label', `${path}.label`, 'Kennzeichnung', { optional: true, help: 'Wie in der Zeitung angegeben, zum Beispiel: Entgeltliche Einschaltung' }),
          fileField(a, 'image', path, 'Bild', 'image/jpeg,image/png'),
          fileField(a, 'pdf', path, 'PDF', 'application/pdf'),
          a.newFile ? checkbox(a, 'rights', `${path}.rights`, 'Ich darf Bild und PDF veröffentlichen') : null,
        ],
      }))],
    localChecks: (f) => Object.fromEntries(remaining(f.articles).flatMap((a, i) => a.newFile && !a.rights ? [[`articles.${i}.rights`, 'Ohne Zustimmung nicht möglich']] : [])),
    values: (f) => remaining(f.articles).map((a) => ({
      id: a.id, name: a.title,
      fields: [['Medium', a.medium], ['Erschienen', pressDate(a)], ['Titel', a.title], ['Untertitel', a.text], ['Geschrieben von', a.author],
        ['Kennzeichnung', a.label], ['Bild', fileText(a, 'image')], ['PDF', fileText(a, 'pdf')]],
    })),
  },
  contents: {
    page: 'workshops/',
    toForm: (d) => ({ practitioner: d.practitioner.map((m) => m.join('\n')), self_help: d.self_help.join('\n') }),
    toData: (f) => ({ practitioner: f.practitioner.map(lines), self_help: lines(f.self_help) }),
    summary: (d) => [`Practitioner: ${d.practitioner.length} Module`, 'Selbsthilfe'],
    form: (f) => [
      group('Practitioner Ausbildung',
        h('p', { class: 'quiet' }, 'Jede Zeile ist ein Punkt.'),
        f.practitioner.map((_, i) => field(f.practitioner, i, `practitioner.${i}`, `Modul ${i + 1}`, { rows: 6, items: true }))),
      group('Workshop Selbsthilfe', field(f, 'self_help', 'self_help', 'Inhalte', { rows: 6, items: true })),
    ],
    values: (f) => [
      ...f.practitioner.map((m, i) => ({ id: `m${i}`, name: `Modul ${i + 1}`, fields: [['', m]] })),
      { id: 's', name: 'Selbsthilfe', fields: [['', f.self_help]] },
    ],
  },
};
const fresh = (name) => VIEWS[name].toForm(online[name].data);
const isChanged = (name) => JSON.stringify(VIEWS[name].toData(draft[name])) !== JSON.stringify(VIEWS[name].toData(fresh(name)));
function excerpt(previous, current) {
  if (previous.includes('\n') && current.includes('\n') && !/\n\n/.test(previous + current)) {
    const x = previous.split('\n'), y = current.split('\n');
    const removed = x.filter((z) => !y.includes(z)), added = y.filter((z) => z.trim() && !x.includes(z));
    if (removed.length || added.length) return [removed.join('\n'), added.join('\n')];
  }
  if (Math.max(previous.length, current.length) < 180 || !previous || !current) return [previous, current];
  let a = 0;
  while (a < previous.length && previous[a] === current[a]) a++;
  let e = 0;
  while (e < Math.min(previous.length, current.length) - a && previous.at(-1 - e) === current.at(-1 - e)) e++;
  const from = Math.max(0, a - 50);
  const piece = (t) => { const to = Math.min(t.length, t.length - e + 50); return (from ? '… ' : '') + t.slice(from, to) + (to < t.length ? ' …' : ''); };
  return [piece(previous), piece(current)];
}
export function changes(previous, current) {
  const whole = (e) => e.fields.filter(([, t]) => t).map(([n, t]) => n ? `${n}: ${t}` : t).join('\n');
  const title = (...parts) => parts.filter(Boolean).join(', ');
  const list = [];
  for (const n of current) {
    const v = previous.find((x) => x.id === n.id);
    if (!v) { list.push({ title: title(n.name, 'neu'), current: whole(n) }); continue; }
    n.fields.forEach(([label, text], i) => {
      if (text === v.fields[i][1]) return;
      const [x, y] = excerpt(v.fields[i][1], text);
      list.push({ title: title(v.name, label), previous: x, current: y || (text ? '' : 'leer') });
    });
  }
  for (const v of previous) if (!current.some((n) => n.id === v.id)) list.push({ title: title(v.name, 'gelöscht'), previous: whole(v) });
  const shared = (x, y) => x.map((e) => e.id).filter((id) => y.some((e) => e.id === id)).join();
  if (shared(previous, current) !== shared(current, previous)) list.push({ title: 'Reihenfolge geändert' });
  return list;
}
const CERTIFICATES = 'certificates';
let cert;
function certDefaults({ practitioner, self_help }) {
  const modules = Array.from({ length: repoInfo.modules }, (_, i) => practitioner[i]?.date ?? '');
  const days = self_help.map((t) => t.date).sort();
  return {
    course: 'practitioner', names: '',
    practitioner: { modules, date: modules.at(-1) ?? '' },
    self_help: { modules: [], date: days.filter((t) => t <= todayInVienna()).at(-1) ?? days[0] ?? '' },
  };
}
function certForm() {
  cert ??= certDefaults(online.dates.data);
  const k = cert[cert.course];
  const dateField = (obj, name, path, label) => field(obj, name, path, label, { type: 'date', help: obj[name] ? longDate(obj[name]) : null, afterChange: render });
  return [
    h('section', { class: 'group' },
      field(cert, 'course', 'course', 'Kurs', { options: Object.entries(certificate.COURSES).map(([n, { title }]) => [n, title]), afterChange: () => { errors = {}; render(); } }),
      k.modules.length ? h('div', { class: 'row' }, k.modules.map((_, i) => dateField(k.modules, i, `modules.${i}`, `Modul ${i + 1}`))) : null,
      dateField(k, 'date', 'date', cert.course === 'practitioner' ? 'Abschlussprüfung' : 'Datum'),
      field(cert, 'names', 'names', 'Namen', { rows: 6, help: 'Mit Titel, ein Name je Zeile. Die Namen werden nicht gespeichert.' })),
    h('p', { class: 'foot' }, h('button', { type: 'button', class: 'button', onclick: certDownload }, 'PDF herunterladen')),
  ];
}
function certDownload(e) {
  const { value, errors: found } = validateCertificate({ course: cert.course, ...cert[cert.course], names: lines(cert.names) });
  if (Object.keys(found).length) return showErrors(found);
  return createPdf(e.target, 'certificate', certificate.fileName(value), (material) => certificate.generate(value, online.contents.data.practitioner, material));
}
async function createPdf(trigger, templateName, name, generate) {
  trigger.disabled = true;
  trigger.textContent = 'Wird erstellt';
  let r;
  try {
    const [material, template] = await Promise.all([certificate.load(), github.template(access, templateName)]);
    r = template.ok ? await generate({ ...material, template: template.content }) : template;
  } catch (f) {
    console.error(f.message);
    r = { kind: 'failure' };
  }
  trigger.disabled = false;
  trigger.textContent = 'PDF herunterladen';
  if (r.errors) return showErrors(r.errors);
  if (!r.content) return showDialog('Nicht erstellt', h('p', { class: 'changes' }, MESSAGES[r.kind]), [['Schließen']]);
  if (Object.keys(errors).length) { errors = {}; render(); }
  download(r.content, name);
}
const LETTERS = 'letters';
let bill;
const addDays = (iso, n) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);
function periodText(dates) {
  const [first, last] = [dates[0], dates.at(-1)];
  if (!first || first === last) return first ? dateText(first) : '';
  return `${first.slice(0, 4) === last.slice(0, 4) ? dateText(first).replace(/ \d+$/, '') : dateText(first)} bis ${dateText(last)}`;
}
function billDefaults({ practitioner, self_help }, prices) {
  const today = todayInVienna(), due = addDays(today, 14);
  const days = self_help.map((t) => t.date).sort();
  const restDue = practitioner.length ? addDays(practitioner[0].date, -14) : '';
  const late = restDue && restDue <= due;
  const { price, deposit } = prices.practitioner;
  const single = (amount, period) => ({ period, price: amount, items: [], now: amount, restDue: '', payments: [{ amount, date: today }] });
  return {
    kind: 'confirmation', offer: 'practitioner', customer: '', salutation: '', address: '', number: '', date: today, due,
    practitioner: {
      period: periodText(practitioner.map((t) => t.date)), price, items: [], now: late ? price : deposit, restDue,
      payments: [deposit, toCents(price - deposit) / 100].filter((n) => n > 0).map((amount) => ({ amount, date: '' })),
    },
    self_help: single(prices.self_help.price, periodText([days.filter((t) => t >= today)[0] ?? days.at(-1)].filter(Boolean))),
    session: single(prices.session.price, ''),
    other: { title: '', ...single('', '') },
  };
}
function priceChanged(k, before) {
  const total = totalCents(k);
  if (total > 0) {
    if (k.now === '' || toCents(k.now) === before || toCents(k.now) > total) k.now = total / 100;
    const last = k.payments.at(-1);
    const rest = total - k.payments.slice(0, -1).reduce((s, p) => s + (toCents(p.amount) || 0), 0);
    if (last && rest > 0) last.amount = rest / 100;
  }
  render();
}
function billForm() {
  bill ??= billDefaults(online.dates.data, online.prices.data);
  const k = bill[bill.offer], invoice = bill.kind === 'invoice', total = totalCents(k), other = bill.offer === 'other';
  const follow = () => priceChanged(k, total);
  const again = () => { errors = {}; render(); };
  const choices = (o) => Object.entries(o).map(([n, { title }]) => [n, title]);
  const dateField = (obj, name, path, label, help) => field(obj, name, path, label, { type: 'date', help: help ?? (obj[name] ? longDate(obj[name]) : null), afterChange: render });
  const money = (obj, name, path, label, o) => field(obj, name, path, label, { number: 'decimal', prefix: '€', afterChange: render, ...o });
  const open = total - k.payments.reduce((s, p) => s + toCents(p.amount), 0);
  return [
    h('section', { class: 'group' },
      h('div', { class: 'row' },
        field(bill, 'kind', 'kind', 'Dokument', { options: choices(letter.KINDS), afterChange: again }),
        field(bill, 'offer', 'offer', 'Art', { options: choices(letter.OFFERS), afterChange: again })),
      h('div', { class: 'row' },
        field(bill, 'customer', 'customer', 'Name', { help: 'Mit Titel. Wird nicht gespeichert.' }),
        field(bill, 'salutation', 'salutation', 'Anrede', { optional: true, help: 'Zum Beispiel Frau Berger. Sonst steht der ganze Name im Gruß.' })),
      field(bill, 'address', 'address', 'Anschrift', { rows: 2, items: true, optional: true, help: invoice ? null : 'Fehlt sie, bittet die Buchungsbestätigung darum.' }),
      h('div', { class: 'row' },
        field(bill, 'number', 'number', `${letter.KINDS[bill.kind].reference}snummer`, { help: 'Zum Beispiel 2027-001, jede Nummer nur einmal' }),
        dateField(bill, 'date', 'date', 'Datum'))),
    group('Leistung und Preis',
      other ? field(k, 'title', 'title', 'Bezeichnung', { help: 'Zum Beispiel Vortrag oder Skript' }) : null,
      field(k, 'period', 'period', other ? 'Termin oder Zusatz' : 'Termin', { optional: other, help: 'Zum Beispiel 12. Jänner 2027' }),
      money(k, 'price', 'price', 'Preis', { afterChange: follow }),
      k.items.map((e, i) => h('div', { class: 'slot' },
        field(e, 'title', `items.${i}.title`, 'Weitere Position'),
        field(e, 'note', `items.${i}.note`, 'Zusatz', { optional: true }),
        money(e, 'amount', `items.${i}.amount`, 'Betrag', { number: 'text', signed: true, afterChange: follow }),
        h('div', { class: 'full' }, button('Löschen', () => { k.items.splice(i, 1); errors = {}; follow(); })))),
      k.items.length < MAX_ITEMS ? h('div', {}, button('Position hinzufügen', () => addEntry(k.items, 'items', { title: '', note: '', amount: '' }))) : null,
      k.items.length ? h('p', { class: 'quiet' }, `Gesamtbetrag: ${letter.euro(total)}. Ein Rabatt ist ein Betrag mit Minus, zum Beispiel -50.`) : null),
    invoice ? group('Zahlungen',
      k.payments.map((p, i) => h('div', { class: 'slot' },
        dateField(p, 'date', `payments.${i}.date`, 'Zahlungseingang am'),
        money(p, 'amount', `payments.${i}.amount`, 'Betrag'),
        h('div', { class: 'full' }, button('Löschen', () => removeEntry(k.payments, i))))),
      h('div', {}, button('Zahlung hinzufügen', () => { k.payments.push({ date: '', amount: open > 0 ? open / 100 : '' }); render(); })),
      open > 0 ? h('p', { class: 'quiet' }, `Offen: ${letter.euro(open)}. Die Rechnung zeigt dafür die Bankverbindung.`) : null,
      open > 0 ? dateField(bill, 'due', 'due', 'Fällig am') : null)
      : group('Zahlung',
        h('div', { class: 'row' }, money(k, 'now', 'now', 'Jetzt zu zahlen'), dateField(bill, 'due', 'due', 'Fällig am')),
        toCents(k.now) < total ? dateField(k, 'restDue', 'restDue', `Restbetrag ${letter.euro(total - toCents(k.now))} fällig am`) : null),
    h('p', { class: 'foot' }, h('button', { type: 'button', class: 'button', onclick: billDownload }, 'PDF herunterladen')),
  ];
}
function billDownload(e) {
  const { kind, offer, customer, salutation, address, number, date, due } = bill;
  const items = bill[offer].items.map(({ title, note, amount }) => ({ title, note, amount }));
  const { value, errors: found } = validateLetter({ kind, offer, customer, salutation, address: lines(address), number, date, due, ...bill[offer], items });
  if (Object.keys(found).length) return showErrors(found);
  const terms = { modules: repoInfo.modules, cancellation: repoInfo.cancellation };
  return createPdf(e.target, 'letter', letter.fileName(value), (material) => letter.generate(value, terms, material));
}
const MATERIALS = 'materials';
const sizeText = (n) => n < 1e6 ? `${Math.ceil(n / 1000)} KB` : `${(n / 1e6).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
function materialList() {
  const { ok, list, kind } = repoInfo.materials;
  if (!ok || !list.length) return [h('p', { class: 'notice' }, ok ? 'Noch keine Unterlagen.' : MESSAGES[kind])];
  return [h('ul', { class: 'materials' }, list.map(({ name, size: n }) => h('li', {},
    h('div', {}, h('h2', {}, github.titleOf(name)), h('span', { class: 'quiet' }, `PDF, ${sizeText(n)}`)),
    h('button', { type: 'button', class: 'button button--quiet button--small', 'aria-label': `${github.titleOf(name)} herunterladen`, onclick: (e) => fetchMaterial(e.target, name) }, 'Herunterladen'))))];
}
async function fetchMaterial(trigger, name) {
  trigger.disabled = true;
  trigger.textContent = 'Wird geladen';
  const r = await github.material(access, name);
  trigger.disabled = false;
  trigger.textContent = 'Herunterladen';
  if (!r.ok) return showDialog('Nicht geladen', h('p', { class: 'changes' }, MESSAGES[r.kind]), [['Schließen']]);
  download(r.content, name);
}
const EXTRA = {
  [LETTERS]: { title: 'Buchung und Rechnung', summary: 'Bestätigung oder Rechnung als PDF', content: billForm },
  [CERTIFICATES]: { title: 'Zertifikate', summary: 'PDF zum Ausdrucken', content: certForm },
  [MATERIALS]: { title: 'Unterlagen', summary: 'Skripte und Prüfung als PDF', content: materialList },
};
async function start() {
  let vault;
  try {
    const r = await fetch('vault.json', { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    vault = await r.json();
  } catch { return showMessage(MESSAGES.network, start); }
  const remembered = await rememberedKey();
  access = remembered && await open(remembered, vault);
  if (access) return load();
  if (remembered) await forgetKey();
  showLogin(vault);
}
function showLogin(vault) {
  const password = h('input', { type: 'password', id: 'password', autocomplete: 'current-password', required: true, 'aria-describedby': 'wrong' });
  const stay = h('input', { type: 'checkbox' });
  const wrong = h('span', { class: 'error', id: 'wrong', role: 'alert' });
  const trigger = h('button', { type: 'submit', class: 'button start' }, 'Anmelden');
  page.replaceChildren(h('h1', {}, 'Redaktion'), h('form', { class: 'login', onsubmit: async (e) => {
    e.preventDefault();
    trigger.disabled = true;
    wrong.textContent = '';
    const key = await deriveKey(password.value, vault);
    access = await open(key, vault);
    if (access) {
      if (stay.checked) await rememberKey(key);
      return load();
    }
    trigger.disabled = false;
    wrong.textContent = 'Das Passwort stimmt nicht.';
    password.setAttribute('aria-invalid', 'true');
    password.select();
  } },
    h('input', { type: 'text', autocomplete: 'username', value: 'Redaktion', readonly: true, hidden: true }),
    h('div', {}, h('label', { class: 'field', for: 'password' }, 'Passwort'), password, wrong),
    h('label', { class: 'check' }, stay, 'Auf diesem Gerät angemeldet bleiben'),
    trigger));
  password.focus();
}
async function logout() {
  await forgetKey();
  location.reload();
}
const showMessage = (text, retry) => page.replaceChildren(h('h1', {}, 'Redaktion'), h('p', { class: 'notice' }, text),
  h('p', { class: 'foot buttons' }, button('Neu laden', retry), access ? button('Abmelden', logout) : null));
const DRAFT_KEY = 'editor-draft';
function saveDrafts() {
  const pending = Object.keys(online).filter(isChanged).map((n) => [n, { base: online[n].base, form: draft[n] }]);
  try {
    if (pending.length) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(Object.fromEntries(pending)));
    else sessionStorage.removeItem(DRAFT_KEY);
  } catch {  }
}
async function load(reported) {
  const r = await github.load(access);
  if (!r.ok) return showMessage(MESSAGES[r.kind], () => load(reported));
  repoInfo = r;
  history = r.history;
  let remembered = {};
  try { remembered = JSON.parse(sessionStorage.getItem(DRAFT_KEY)) ?? {}; } catch {  }
  for (const name of Object.keys(SECTIONS)) {
    online[name] = r.sections[name];
    draft[name] = remembered[name]?.base === online[name].base ? remembered[name].form : fresh(name);
  }
  render();
  const discarded = Object.keys(SECTIONS).filter((n) => remembered[n] && remembered[n].base !== online[n].base && n !== reported);
  if (discarded.length) {
    showDialog(discarded.map((n) => SECTIONS[n].title).join(', '),
      h('p', { class: 'changes' }, 'Inzwischen woanders geändert. Bitte die Änderung noch einmal eintragen.'), [['Schließen']]);
  }
  if (history[0]) watch(history[0]);
}
async function watch(entry) {
  for (let i = 0; i < 60; i++) {
    const r = await github.status(access, entry.commit);
    if (!r.ok) return;
    if (entry.status !== r.status) { entry.status = r.status; if (!currentView()) render(); }
    if (r.status !== 'running') return;
    await new Promise((resolve) => setTimeout(resolve, 10_000));
  }
}
const page = document.getElementById('page');
const dialog = document.getElementById('dialog');
const currentView = () => { const n = location.hash.slice(1); return Object.hasOwn(VIEWS, n) || Object.hasOwn(EXTRA, n) ? n : ''; };
function updateBar() {
  const name = currentView();
  document.getElementById('bar').hidden = !name || Object.hasOwn(EXTRA, name) || !isChanged(name);
  saveDrafts();
}
function formatTime(iso) {
  const d = new Date(iso);
  const o = { timeZone: 'Europe/Vienna' };
  return `${longDate(new Intl.DateTimeFormat('sv-SE', o).format(d), false)}, ${new Intl.DateTimeFormat('de-AT', { ...o, hour: '2-digit', minute: '2-digit' }).format(d)} Uhr`;
}
function overview() {
  const [first] = [access.expires, access.documents?.expires].filter(Boolean).sort();
  const expires = first ? new Date(first) : null;
  const soon = expires && expires - Date.now() < 30 * 24 * 60 * 60 * 1000;
  return [
    h('h1', {}, 'Redaktion'),
    soon ? h('p', { class: 'notice' }, `Der Zugang läuft am ${formatTime(expires).split(',')[0]} ab. Bitte der Webseiten-Betreuung Bescheid geben.`) : null,
    h('nav', { class: 'sections', 'aria-label': 'Bereiche' }, Object.entries(VIEWS).map(([name, a]) =>
      h('a', { href: `#${name}` },
        h('strong', {}, SECTIONS[name].title),
        a.summary(online[name].data).map((z) => h('span', {}, z)),
        isChanged(name) ? h('span', { class: 'pending' }, 'Änderungen noch nicht veröffentlicht') : null,
        arrow())),
      Object.entries(EXTRA).map(([name, x]) => h('a', { href: `#${name}` }, h('strong', {}, x.title), h('span', {}, x.summary), arrow()))),
    history.length ? h('section', { class: 'history' }, h('h2', {}, 'Letzte Änderungen'),
      h('ul', {}, history.map((v) => h('li', {}, h('span', {}, v.text), h('span', { class: 'quiet' }, v.status && v.status !== 'online' ? STATUS[v.status] : formatTime(v.time)))))) : null,
    h('p', { class: 'foot' }, button('Abmelden', logout)),
  ];
}
function render() {
  const name = currentView();
  const extra = EXTRA[name];
  const path = document.activeElement?.dataset?.path;
  document.title = `${extra ? extra.title : name ? SECTIONS[name].title : 'Redaktion'} | Claudia Gaida`;
  const back = h('a', { class: 'back', href: '#' }, arrow(), 'Übersicht');
  page.replaceChildren(...(extra ? [back, h('h1', {}, extra.title), ...extra.content()] : name ? [
    back,
    h('div', { class: 'head' }, h('h1', {}, SECTIONS[name].title),
      h('a', { href: '../' + VIEWS[name].page, target: '_blank', rel: 'noopener' }, 'Auf der Webseite ansehen')),
    ...VIEWS[name].form(draft[name], online[name].data),
  ] : overview()).filter(Boolean));
  if (path) page.querySelector(`[data-path="${CSS.escape(path)}"]`)?.focus({ preventScroll: true });
  updateBar();
}
function showDialog(title, content, buttons) {
  dialog.replaceChildren(h('h2', { id: 'dialog-title' }, title), content ?? '',
    h('div', { class: 'buttons' }, buttons.map(([text, action, className = '']) => button(text, () => { if (!(action?.() instanceof Promise)) dialog.close(); }, className))));
  if (!dialog.open) dialog.showModal();
}
function showErrors(found) {
  errors = found;
  render();
  const first = page.querySelector('[aria-invalid="true"]');
  if (!first) return showDialog(EXTRA[currentView()] ? 'Nicht erstellt' : 'Nicht gespeichert', h('p', { class: 'changes' }, Object.values(found)[0]), [['Schließen']]);
  first.scrollIntoView({ block: 'center' });
  first.focus({ preventScroll: true });
}
async function save(name) {
  for (const b of dialog.querySelectorAll('button')) b.disabled = true;
  dialog.querySelector('.button:not(.button--quiet)').textContent = 'Wird gespeichert';
  const r = await github.save(access, { section: name, base: online[name].base, data: VIEWS[name].toData(draft[name]), picked });
  if (r.ok) {
    repoInfo.files = r.files;
    expanded.clear();
    online[name] = { base: r.base, data: r.data };
    draft[name] = fresh(name);
    if (name === 'dates') cert = null;
    if (name === 'dates' || name === 'prices') bill = null;
    const entry = { ...r.entry, status: 'running' };
    history = [entry, ...history].slice(0, 5);
    dialog.close();
    saveDrafts();
    location.hash = '';
    watch(entry);
  } else if (r.kind === 'invalid') {
    dialog.close();
    showErrors(r.errors);
  } else {
    showDialog('Nicht gespeichert', h('p', { class: 'changes' }, MESSAGES[r.kind]),
      [['Schließen', null, 'button--quiet'], ...(r.kind === 'stale' ? [['Neu laden', () => { load(name); }]] : [])]);
  }
}
document.getElementById('discard').addEventListener('click', () => {
  const name = currentView();
  showDialog('Änderungen verwerfen?', null, [['Abbrechen', null, 'button--quiet'], ['Verwerfen', () => {
    draft[name] = fresh(name);
    errors = {};
    render();
  }]]);
});
document.getElementById('publish').addEventListener('click', () => {
  const name = currentView();
  const { value, errors: found } = validate(name, VIEWS[name].toData(draft[name]), { previous: online[name].data, modules: repoInfo.modules, files: allFiles(repoInfo.files, picked) });
  Object.assign(found, VIEWS[name].localChecks?.(draft[name]));
  if (Object.keys(found).length) return showErrors(found);
  if (Object.keys(errors).length) { errors = {}; render(); }
  if (JSON.stringify(value) === JSON.stringify(online[name].data)) {
    draft[name] = fresh(name);
    return render();
  }
  const list = h('ul', { class: 'changes', tabindex: '0' }, changes(VIEWS[name].values(fresh(name)), VIEWS[name].values(draft[name])).map((a) => h('li', {},
    h('strong', {}, a.title), a.previous ? h('del', {}, a.previous) : null, a.current ? h('ins', {}, a.current) : null)));
  showDialog(SECTIONS[name].title, list, [['Abbrechen', null, 'button--quiet'], ['Veröffentlichen', () => save(name)]]);
});
window.addEventListener('hashchange', () => {
  if (!online.dates) return;
  errors = {};
  render();
  window.scrollTo(0, 0);
  page.focus({ preventScroll: true });
});
if (window.top === window.self) start();
