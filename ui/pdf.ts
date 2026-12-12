// PDF with the built-in Courier fonts: same 10-per-inch grid, selectable text, nothing to embed.
import { pagesFor, runs, type RenderOptions } from './formats';
import { PAPER } from './layout';
import type { Script } from './model';

// Windows-1252 characters that are not at their Unicode position
const WIN: Record<string, number> = Object.fromEntries(
  [...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'].map((c, i) => [
    c,
    [128, 130, 131, 132, 133, 134, 135, 136, 137, 138, 139, 140, 142, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 158, 159][i],
  ]),
);
const code = (c: string) => {
  const n = c.codePointAt(0)!;
  return (n >= 32 && n < 127) || (n >= 160 && n < 256) ? n : (WIN[c] ?? -1);
};

/** characters the PDF cannot show, to report before exporting */
export function unsupported(script: Script): string[] {
  const all = [...script.lines.map((l) => l.text), ...Object.values(script.title)].join('').replace(/\s/g, '');
  return [...new Set([...all])].filter((c) => code(c) < 0 && code(c.toUpperCase()) < 0);
}

const literal = (s: string) =>
  [...s].map((c) => {
    const n = code(c);
    const ch = String.fromCharCode(n < 0 ? 63 : n);
    return '\\()'.includes(ch) ? `\\${ch}` : ch;
  }).join('');

export function toPdf(script: Script, options: RenderOptions = {}): Uint8Array {
  const [w, h] = PAPER[script.template.paper].map((v) => Math.round(v * 72));
  const objects: string[] = [];
  const add = (body: string) => objects.push(body);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // the page list, filled in below
  for (const font of ['Courier', 'Courier-Bold', 'Courier-Oblique', 'Courier-BoldOblique'])
    add(`<< /Type /Font /Subtype /Type1 /BaseFont /${font} /Encoding /WinAnsiEncoding >>`);
  const kids: number[] = [];
  for (const page of pagesFor(script, options).pages) {
    let content = '';
    if (options.watermark) {
      const size = 54;
      const half = (options.watermark.length * size * 0.6) / 2;
      const r = Math.SQRT1_2;
      content += `q 0.87 g BT /F1 ${size} Tf ${r} ${r} ${-r} ${r} ${(w / 2 - half * r).toFixed(1)} ${(h / 2 - half * r).toFixed(1)} Tm (${literal(options.watermark)}) Tj ET Q\n`;
    }
    for (const row of page.rows) {
      let x = row.x * 7.2;
      const y = h - (row.y + 1) * 12 + 2.5;
      if (row.highlight) content += `q 0.87 g ${x.toFixed(1)} ${(y - 2.5).toFixed(1)} ${(row.text.length * 7.2).toFixed(1)} 12 re f Q\n`;
      for (const run of runs(row.text, row.marks)) {
        const font = 1 + (run.kinds.has('b') ? 1 : 0) + (run.kinds.has('i') ? 2 : 0);
        content += `BT /F${font} 12 Tf ${x.toFixed(1)} ${y.toFixed(1)} Td (${literal(run.text)}) Tj ET\n`;
        const width = run.text.length * 7.2;
        if (run.kinds.has('u')) content += `${x.toFixed(1)} ${(y - 2).toFixed(1)} ${width.toFixed(1)} 0.6 re f\n`;
        x += width;
      }
    }
    const stream = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents ${stream} 0 R >>`));
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = objects.map((body, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0) & 255);
}
