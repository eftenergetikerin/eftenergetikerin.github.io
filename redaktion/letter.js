import { dateText, toCents, totalCents } from './validation.js';
import { typesetter, wrap } from './certificate.js';
import { qrCode, transfer } from './qr.js';
export const KINDS = {
  confirmation: { title: 'Buchungsbestätigung', number: 'Buchung', reference: 'Buchung' },
  invoice: { title: 'Rechnung', number: 'Rechnungsnummer', reference: 'Rechnung' },
};
export const OFFERS = {
  practitioner: { title: 'Practitioner Ausbildung', item: 'EFT 2.0 Practitioner', welcome: 'Ich freue mich, Sie bei meiner Ausbildung begrüßen zu dürfen.', place: ' Ihres Platzes', fee: 'Die Kursgebühr' },
  self_help: { title: 'Workshop Selbsthilfe', item: 'EFT 2.0 Workshop Selbsthilfe', welcome: 'Ich freue mich, Sie bei meinem Workshop begrüßen zu dürfen.', place: ' Ihres Platzes', fee: 'Die Kursgebühr' },
  session: { title: 'Einzelsitzung', item: 'EFT 2.0 Einzelsitzung', welcome: 'Ich freue mich auf unseren Termin.', place: ' Ihres Termins', fee: 'Der Betrag' },
  other: { title: 'Anderes', welcome: 'Ich freue mich sehr darüber.', place: '', fee: 'Der Betrag' },
};
const GARNET = [0x8a, 0x1c, 0x24], PLUM = [0x2c, 0x23, 0x29], GREY = [0x5b, 0x4e, 0x56], RULE = [0xd3, 0xca, 0xd1], WALL = [0xf3, 0xf0, 0xf2], WHITE = [255, 255, 255];
const LEFT = 62.36, WIDTH = 470.55, RIGHT = LEFT + WIDTH, META = 340.16;
const ASCENT = 1.054;
const SCALES = [1, 0.95, 0.9, 0.86];
const END = 768;
const BOX = { height: 104, radius: 11.34, pad: 18, top: 10.5, row: 17.2, code: 76, white: 84, edge: 10 };
export const euro = (cents) => `${cents < 0 ? '– ' : ''}€ ${(Math.abs(cents) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })}`;
const WORDS = { '1 Monat': 'einem Monat', '1 Woche': 'einer Woche', '2 Wochen': 'zwei Wochen', '3 Wochen': 'drei Wochen' };
export function cancellationText(terms) {
  const parts = terms.map((t) => `ab ${t.replace(/^\d+ [A-Z][a-z]+/, (z) => WORDS[z] ?? z).replace(' der Gesamtkosten', '').replace(':', '')}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} und ${parts.at(-1)}` : parts[0];
  return `Bei einer Stornierung fallen ${list} der gesamten Kursgebühr an.`;
}
const QUESTIONS = 'Bei Fragen bin ich gerne für Sie da.';
class Unprintable extends Error {
  constructor(errors) { super('Does not fit'); this.errors = errors; }
}
export async function generate(value, terms, material) {
  let result;
  for (const scale of SCALES) {
    result = await compose(value, terms, material, scale);
    if (!result.errors?.all) break;
  }
  return result;
}
async function compose(value, { modules, cancellation }, { pdf, light, regular, bold, template }, scale) {
  const SIZE = 10.96 * scale, LINE = 15.2 * scale, PARAGRAPH = 24.5 * scale, ROW = 23.3 * scale;
  const { kind, offer } = value;
  const source = await pdf.PDFDocument.load(template, { updateMetadata: false });
  const info = Object.fromEntries(source.getInfoDict().entries().map(([k, v]) => [k.decodeText(), v.decodeText?.()]));
  const doc = await pdf.PDFDocument.create();
  doc.registerFontkit(pdf.fontkit);
  const options = { subset: true, features: { kern: true, liga: true, lnum: true } };
  const fonts = { light: await doc.embedFont(light, options), regular: await doc.embedFont(regular, options), bold: await doc.embedFont(bold, options) };
  const [background] = await doc.embedPdf(source, [0]);
  const page = doc.addPage([background.width, background.height]);
  page.drawPage(background);
  const { width, draw } = typesetter(pdf);
  const color = (c) => pdf.rgb(...c.map((f) => f / 255));
  const text = (t, x, y, { font = fonts.regular, size = SIZE, ink = PLUM } = {}) => draw(page, font, t, x, background.height - y - ASCENT * size, size, ink);
  const textRight = (t, y, o) => text(t, RIGHT - width(o?.font ?? fonts.regular, t, SIZE), y, o);
  const rule = (y, ink, thickness = 0.5) => page.drawLine({ start: { x: LEFT, y: background.height - y }, end: { x: RIGHT, y: background.height - y }, thickness, color: color(ink) });
  const rectangle = (x, y, w, h, r, ink) => page.drawSvgPath(
    `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`,
    { x, y: background.height - y, color: color(ink), borderWidth: 0 });
  const fit = (t, space, path, font = fonts.regular) => {
    const missing = [...t].find((z) => !font.embedder.font.hasGlyphForCodePoint(z.codePointAt(0)));
    if (missing) throw new Unprintable({ [path]: `Das Zeichen ${missing} gibt es in der Schrift nicht` });
    const lines = wrap(t, space, (z) => width(font, z, SIZE));
    if (lines.some((z) => width(font, z, SIZE) > space)) throw new Unprintable({ [path]: 'Zu lang für eine Zeile' });
    return lines;
  };
  let y = 122;
  const paragraph = (t, { start = '', path = 'all', ...o } = {}) => {
    const lines = fit(start + t, WIDTH - (start ? 4 : 0), path);
    if (start) text(start.trim(), LEFT, y, { font: fonts.bold });
    lines.forEach((z, i) => text(i ? z : z.slice(start.length), LEFT + (start && !i ? width(fonts.bold, start, SIZE) : 0), y + i * LINE, o));
    y += (lines.length - 1) * LINE + PARAGRAPH;
  };
  const row = (title, cents, { sub = [], beside = '', item = false, total = false } = {}) => {
    const font = item || total ? fonts.bold : undefined;
    title.forEach((z, i) => text(z, LEFT, y + i * LINE, { font }));
    if (beside) text(beside, LEFT + width(font, title[0], SIZE) + 8, y, { ink: GREY });
    sub.forEach((z, i) => text(z, LEFT, y + (title.length + i) * LINE, { ink: GREY }));
    textRight(euro(cents), y, { font: total ? fonts.bold : undefined });
    y += (title.length + sub.length - 1) * LINE;
    rule(y + ROW - 5.3, RULE);
    y += ROW;
  };
  const payment = (cents, due, label) => {
    const reference = `${KINDS[kind].reference} ${value.number}`;
    const code = qrCode(transfer({ holder: info.AccountHolder, iban: info.IBAN, cents, reference }));
    if (!code) throw new Unprintable({ number: 'Zu lang für den QR-Code' });
    rectangle(LEFT, y, WIDTH, BOX.height, BOX.radius, WALL);
    [[label, euro(cents), fonts.bold], ['Fällig am', dateText(due), fonts.bold], ['Empfängerin', info.AccountHolder], ['IBAN', info.IBAN], ['Verwendungszweck', reference]]
      .forEach(([name, content, font], i) => {
        text(name, LEFT + BOX.pad, y + BOX.top + i * BOX.row, { ink: GREY });
        text(content, LEFT + 129.75, y + BOX.top + i * BOX.row, { font });
      });
    const edge = RIGHT - BOX.edge - BOX.white, top = y + (BOX.height - BOX.white) / 2, quiet = (BOX.white - BOX.code) / 2;
    rectangle(edge, top, BOX.white, BOX.white, 5.67, WHITE);
    const module = BOX.code / code.length;
    const numbers = (...n) => n.map((v) => pdf.PDFNumber.of(v));
    page.pushOperators(pdf.PDFOperator.of('rg', numbers(...PLUM.map((f) => f / 255))));
    code.forEach((line, r) => {
      for (const m of line.map(Number).join('').matchAll(/1+/g)) {
        page.pushOperators(pdf.PDFOperator.of('re', numbers(edge + quiet + m.index * module, background.height - top - quiet - (r + 1) * module, m[0].length * module, module)));
      }
    });
    page.pushOperators(pdf.PDFOperator.of('f'));
    y += BOX.height + 13;
  };
  try {
    const customer = [...fit(value.customer, META - LEFT - 20, 'customer', fonts.bold).map((z) => [z, fonts.bold]),
      ...value.address.flatMap((z) => fit(z, META - LEFT - 20, 'address')).map((z) => [z])];
    customer.forEach(([z, font], i) => text(z, LEFT, y + i * LINE, { font }));
    const label = KINDS[kind].number, x = META + width(fonts.regular, label, SIZE) + 14.17;
    text(label, META, y, { ink: GREY });
    text(fit(value.number, RIGHT - x, 'number')[0], x, y);
    text('Datum', META, y + LINE, { ink: GREY });
    text(dateText(value.date), x, y + LINE);
    y += Math.max(customer.length, 3) * LINE + 9;
    text(KINDS[kind].title, LEFT, y, { font: fonts.light, size: 29.9 });
    y += 51;
    const price = totalCents(value), paid = value.payments.reduce((s, p) => s + toCents(p.amount), 0);
    const now = kind === 'confirmation' ? toCents(value.now) : price - paid;
    const title = value.title ?? (offer === 'practitioner' ? `${OFFERS[offer].item}, Modul 1 bis ${modules}` : OFFERS[offer].item);
    const { welcome, place } = OFFERS[offer], fee = value.items.length ? 'Der Gesamtbetrag' : OFFERS[offer].fee, deposit = kind === 'confirmation' && now < price;
    paragraph(`Guten Tag ${value.salutation || value.customer},`, { path: value.salutation ? 'salutation' : 'customer' });
    if (kind === 'confirmation') {
      paragraph(`vielen Dank für Ihre ${offer === 'other' ? 'Buchung' : 'Anmeldung'} und Ihr Vertrauen. ${welcome} Für die verbindliche Reservierung${place} bitte ich Sie um folgende ${deposit ? 'Anzahlung' : 'Zahlung'}.`);
    } else paragraph(now ? `herzlichen Dank für Ihr Vertrauen. Es ist mir eine Freude, Sie begleiten zu dürfen. Für den offenen Betrag bitte ich Sie um eine Überweisung bis ${dateText(value.due)}.`
      : `herzlichen Dank für Ihre Zahlung und Ihr Vertrauen. ${fee} ist vollständig bei mir eingelangt.`);
    y += 4;
    rule(y, GARNET, 0.8);
    y += 5.3;
    const space = WIDTH - 90;
    row(fit(title, space, 'title', fonts.bold), toCents(value.price), { sub: value.period ? fit(value.period, space, 'period') : [], item: true });
    value.items.forEach((e, i) => {
      const name = fit(e.title, space, `items.${i}.title`, fonts.bold), note = e.note ? fit(e.note, space, `items.${i}.note`) : [];
      const beside = name.length === 1 && note.length === 1 && width(fonts.bold, name[0], SIZE) + 8 + width(fonts.regular, note[0], SIZE) <= space;
      row(name, toCents(e.amount), { ...(beside ? { beside: note[0] } : { sub: note }), item: true });
    });
    if (kind === 'confirmation') {
      if (deposit && value.items.length) row(['Gesamtbetrag'], price);
      row([deposit ? 'Anzahlung' : 'Gesamtbetrag'], now, { total: true });
      if (deposit) row([`Restbetrag, fällig am ${dateText(value.restDue)}`], price - now);
    } else {
      row(['Gesamtbetrag'], price);
      for (const p of value.payments) row([`Zahlungseingang am ${dateText(p.date)}`], toCents(p.amount));
      row(['Offener Betrag'], now, { total: true });
    }
    const scan = 'Für eine einfache Überweisung können Sie den QR-Code mit Ihrer Banking-App scannen.';
    y += 3;
    if (kind === 'invoice') paragraph(info.TaxNote, { ink: GREY });
    if (now) { y += kind === 'invoice' ? 0 : 8; payment(now, value.due, deposit ? 'Anzahlungsbetrag' : 'Betrag'); }
    if (kind === 'confirmation') {
      paragraph([scan, `Mit der Überweisung ${deposit ? 'der Anzahlung ' : ''}ist Ihre Buchung verbindlich.`, 'Sobald der Gesamtbetrag bei mir eingelangt ist, erhalten Sie Ihre Rechnung.',
        value.address.length ? '' : 'Bitte senden Sie mir dafür Ihre Rechnungsanschrift per E-Mail.'].filter(Boolean).join(' '));
      if (offer === 'practitioner' && cancellation.length) paragraph(cancellationText(cancellation), { start: 'Stornobedingungen: ' });
      paragraph(offer === 'other' ? QUESTIONS : 'Ich freue mich auf die gemeinsame Zeit!');
    } else if (now) paragraph(`${scan} ${QUESTIONS}`);
    else if (offer === 'practitioner') paragraph('Ich freue mich auf ein persönliches Kennenlernen und die gemeinsame Zeit!');
    else paragraph(QUESTIONS);
    text('Herzliche Grüße', LEFT, y);
    text(info.Name, LEFT, y + LINE);
    if (y + 2 * LINE > END) throw new Unprintable({ all: 'Das passt nicht auf eine Seite. Bitte Positionen oder Zahlungen zusammenfassen.' });
  } catch (e) {
    if (e instanceof Unprintable) return { errors: e.errors };
    throw e;
  }
  doc.setTitle(`${KINDS[kind].title} ${value.number}`);
  doc.setAuthor(info.Name);
  doc.setLanguage('de-AT');
  return { content: await doc.save() };
}
export const fileName = ({ kind, number, customer }) => `${KINDS[kind].title} ${number} ${customer}.pdf`.replace(/[\\/:*?"|]/g, '-');
