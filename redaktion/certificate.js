import { dateText } from './validation.js';
export const COURSES = {
  practitioner: {
    title: 'Practitioner Ausbildung', course: 'EFT 2.0 Practitioner', before: 'hat an der Ausbildung zum',
    after: (day) => [`teilgenommen und die Abschlussprüfung am ${day}`, 'erfolgreich abgelegt.'],
  },
  self_help: {
    title: 'Workshop Selbsthilfe', course: 'EFT 2.0 Selbsthilfe', before: 'hat am Workshop',
    after: (day) => [`am ${day} teilgenommen.`],
  },
};
const GARNET = [0x8a, 0x1c, 0x24], PLUM = [0x2c, 0x23, 0x29], GREY = [0x5b, 0x4e, 0x56];
const LEFT = 331.85, WIDTH = 453.5;
const NAME = { size: 37.86, min: 18 };
const BACK = { left: 56.89, width: 731.34, column: 170.08, gap: 17.01, indent: 11.34, bottom: 95 };
const BULLETS = { top: 361.62, size: 11.46, line: 14.755, entry: 19.293 };
const FEATURES = { kern: true, liga: true, lnum: true };
export const shortForm = (bullet) => bullet.replace(/ \([^()]*\)/g, '');
export function wrap(text, width, measure) {
  const lines = [];
  for (const word of text.split(' ')) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && measure(longer) <= width) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}
export function typesetter({ PDFOperator, PDFNumber, PDFHexString, PDFArray }) {
  const shape = (font, text) => font.embedder.font.layout(text, FEATURES);
  const width = (font, text, size) => shape(font, text).positions.reduce((s, p) => s + p.xAdvance, 0) * size / 1000;
  function draw(page, font, text, x, y, size, color) {
    const { glyphs, positions } = shape(font, text);
    const codes = font.encodeText(text).asString().match(/.{4}/g) ?? [];
    const parts = PDFArray.withContext(page.doc.context);
    codes.forEach((z, i) => {
      parts.push(PDFHexString.of(z));
      const tighter = glyphs[i].advanceWidth - positions[i].xAdvance;
      if (tighter) parts.push(PDFNumber.of(tighter));
    });
    const numbers = (...n) => n.map((v) => PDFNumber.of(v));
    page.pushOperators(
      PDFOperator.of('BT'),
      PDFOperator.of('rg', numbers(...color.map((f) => f / 255))),
      PDFOperator.of('Tf', [page.node.newFontDictionary(font.name, font.ref), PDFNumber.of(size)]),
      PDFOperator.of('Td', numbers(x, y)),
      PDFOperator.of('TJ', [parts]),
      PDFOperator.of('ET'),
    );
  }
  return { width, draw };
}
function frontPage(page, { width, draw }, { light, regular }, value, name) {
  const course = COURSES[value.course];
  const day = dateText(value.date);
  draw(page, light, name, LEFT, 364.25, Math.min(NAME.size, NAME.size * WIDTH / width(light, name, NAME.size)), GARNET);
  draw(page, regular, course.before, LEFT, 309.75, 16.44, PLUM);
  draw(page, light, course.course, LEFT, 259.17, 30.88, PLUM);
  course.after(day).forEach((line, i) => draw(page, regular, line, LEFT, 226.87 - i * 22.09, 16.44, PLUM));
  draw(page, regular, `Wien, am ${day}`, LEFT, 69.45, 12.45, PLUM);
}
function layOut(contents, column, measure) {
  for (let scale = 1; scale >= 0.6; scale -= 0.05) {
    const columns = contents.map((bullets) => {
      let y = BULLETS.top;
      return bullets.map((p) => wrap(shortForm(p), column - BACK.indent, (t) => measure(t, BULLETS.size * scale)).map((text, i, all) => {
        const line = { text, y, first: !i };
        y -= (i < all.length - 1 ? BULLETS.line : BULLETS.entry) * scale;
        return line;
      })).flat();
    });
    if (columns.every((s) => s.at(-1).y >= BACK.bottom)) return { scale, columns };
  }
  return null;
}
function backPage(page, { draw }, { light, regular }, value, { scale, columns }, column) {
  columns.forEach((lines, n) => {
    const x = BACK.left + n * (column + BACK.gap);
    page.drawLine({ start: { x, y: 430.27 }, end: { x: x + column, y: 430.27 }, thickness: 0.8, color: page.garnet });
    draw(page, light, `Modul ${n + 1}`, x, 402.84, 21.92, GARNET);
    draw(page, regular, dateText(value.modules[n]), x, 389.7, 10.46, GREY);
    for (const { text, y, first } of lines) {
      if (first) draw(page, regular, '•', x + 1.41, y, BULLETS.size * scale, GARNET);
      draw(page, regular, text, x + BACK.indent, y, BULLETS.size * scale, PLUM);
    }
  });
}
export async function generate(value, contents, { pdf, light, regular, template }) {
  const doc = await pdf.PDFDocument.create();
  doc.registerFontkit(pdf.fontkit);
  const fonts = {
    light: await doc.embedFont(light, { subset: true, features: FEATURES }),
    regular: await doc.embedFont(regular, { subset: true, features: FEATURES }),
  };
  const s = typesetter(pdf);
  const names = value.names.map((n) => n.normalize('NFC'));
  for (const name of names) {
    const missing = [...name].find((z) => !fonts.light.embedder.font.hasGlyphForCodePoint(z.codePointAt(0)));
    if (missing) return { errors: { names: `„${name}“: Das Zeichen ${missing} gibt es in der Schrift nicht` } };
    if (s.width(fonts.light, name, NAME.min) > WIDTH) return { errors: { names: `„${name}“: Zu lang für eine Zeile` } };
  }
  const withBack = value.course === 'practitioner';
  const column = Math.min(BACK.column, (BACK.width - BACK.gap * (contents.length - 1)) / contents.length);
  const layout = withBack && layOut(contents, column, (t, size) => s.width(fonts.regular, t, size));
  if (layout === null) return { errors: { all: 'Die Workshop-Inhalte sind zu lang für die Rückseite' } };
  const [front, back] = await doc.embedPdf(template, [0, 1]);
  const newPage = (background) => {
    const page = doc.addPage([background.width, background.height]);
    page.drawPage(background);
    page.garnet = pdf.rgb(...GARNET.map((f) => f / 255));
    return page;
  };
  for (const name of names) {
    frontPage(newPage(front), s, fonts, value, name);
    if (withBack) backPage(newPage(back), s, fonts, value, layout, column);
  }
  doc.setTitle(`Zertifikat ${COURSES[value.course].course}`);
  doc.setAuthor('Mag. Claudia Gaida BA');
  doc.setLanguage('de-AT');
  return { content: await doc.save() };
}
export const fileName = ({ course, date, names }) =>
  `${names.length === 1 ? `Zertifikat ${names[0].replace(/[\\/:*?"|]/g, '')}` : `Zertifikate ${COURSES[course].course}`} ${date}.pdf`;
let loaded;
export function load() {
  const font = async (n) => {
    const r = await fetch(`vendor/ysabeau-${n}.ttf`);
    if (!r.ok) throw new Error(`Font ${n}: ${r.status}`);
    return new Uint8Array(await r.arrayBuffer());
  };
  loaded ??= Promise.all([import('./vendor/pdf.js'), font(300), font(400), font(600)])
    .then(([pdf, light, regular, bold]) => ({ pdf, light, regular, bold }))
    .catch((e) => { loaded = null; throw e; });
  return loaded;
}
