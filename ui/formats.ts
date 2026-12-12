// Final Draft (FDX), Word (DOCX), plain text, and the page renderer used by preview, print and HTML.
import { PAPER, layout, titleRows, type Layout, type LayoutOptions, type Row } from './layout';
import { HIDDEN, emptyTitle, type Element, type Line, type MarkKind, type Script, type TitlePage } from './model';

export const escapeXml = (s: string) =>
  s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** pieces of a line with the formats that apply to each */
export function runs(text: string, marks: Line['marks'] = []): { text: string; kinds: Set<MarkKind> }[] {
  const cuts = [...new Set([0, text.length, ...marks.flatMap(([a, b]) => [a, b])])].filter((n) => n >= 0 && n <= text.length).sort((a, b) => a - b);
  return cuts.slice(0, -1).map((from, i) => ({
    text: text.slice(from, cuts[i + 1]),
    kinds: new Set(marks.filter(([a, b]) => a <= from && b > from).map(([, , k]) => k)),
  }));
}

const FDX: Partial<Record<Element, string>> = {
  scene: 'Scene Heading', action: 'Action', character: 'Character', paren: 'Parenthetical', dialogue: 'Dialogue',
  transition: 'Transition', shot: 'Shot', centered: 'General', lyrics: 'Lyrics', newact: 'New Act', endact: 'End of Act',
};
const STYLE: Record<MarkKind, string> = { b: 'Bold', i: 'Italic', u: 'Underline' };

/** `skipped` names what FDX cannot carry, so the writer is told. */
export function toFdx(script: Script, options: { anonymous?: boolean } = {}): { text: string; skipped: string[] } {
  const skipped = new Set<string>();
  const paragraphs: string[] = [];
  let newPage = false;
  const paragraph = (line: Line) => {
    const type = FDX[line.type];
    if (!type) return '';
    const attrs = [
      `Type="${type}"`,
      line.type === 'centered' ? 'Alignment="Center"' : '',
      line.type === 'scene' && line.num ? `Number="${escapeXml(line.num)}"` : '',
      newPage ? 'StartsNewPage="Yes"' : '',
    ].filter(Boolean).join(' ');
    newPage = false;
    const texts = runs(line.text, line.marks).map(
      (r) => `<Text${r.kinds.size ? ` Style="${[...r.kinds].map((k) => STYLE[k]).join('+')}"` : ''}>${escapeXml(r.text)}</Text>`,
    );
    return `<Paragraph ${attrs}>${texts.join('') || '<Text></Text>'}</Paragraph>`;
  };
  for (let i = 0; i < script.lines.length; i++) {
    const line = script.lines[i];
    if (line.type === 'pagebreak') newPage = true;
    else if (HIDDEN.includes(line.type)) skipped.add(`${line.type}s`);
    else if (line.type === 'character' && script.lines.slice(i + 1).find((l) => !['paren', 'dialogue'].includes(l.type))?.dual) {
      const block = [paragraph(line)];
      let speakers = 1;
      while (i + 1 < script.lines.length) {
        const next = script.lines[i + 1];
        if (next.type === 'character') { if (!next.dual || speakers++ > 1) break; }
        else if (!['paren', 'dialogue'].includes(next.type)) break;
        block.push(paragraph(script.lines[++i]));
      }
      paragraphs.push(`<Paragraph><DualDialogue>${block.join('')}</DualDialogue></Paragraph>`);
    } else paragraphs.push(paragraph(line));
  }
  if (script.settings.revision) skipped.add('revision marks');
  if (script.settings.pagesLocked) skipped.add('locked pages');
  const t = script.title;
  const page = [t.title, options.anonymous ? '' : t.author && t.credit, options.anonymous ? '' : t.author, t.source, t.draft, options.anonymous ? '' : t.contact]
    .filter(Boolean)
    .flatMap((v) => v.split('\n'))
    .map((v) => `<Paragraph Alignment="Center"><Text>${escapeXml(v)}</Text></Paragraph>`);
  return {
    text: `<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n<FinalDraft DocumentType="Script" Template="No" Version="5">\n<Content>\n${paragraphs.join('\n')}\n</Content>\n<TitlePage><Content>${page.join('')}</Content></TitlePage>\n</FinalDraft>\n`,
    skipped: [...skipped],
  };
}

export function fromFdx(source: string): { lines: Line[]; title: TitlePage; unknown: string[] } {
  // no document type declarations: nothing to expand
  if (/<!DOCTYPE/i.test(source)) throw new Error('unsafe XML');
  const xml = new DOMParser().parseFromString(source, 'text/xml');
  const content = xml.querySelector('FinalDraft > Content');
  if (!content) throw new Error('not a Final Draft script');
  const types = Object.fromEntries(Object.entries(FDX).map(([k, v]) => [v, k as Element]));
  const unknown = new Set<string>();
  const lines: Line[] = [];
  const read = (p: globalThis.Element, dual = false) => {
    const type = p.getAttribute('Type') ?? 'Action';
    let kind = types[type];
    if (!kind) (unknown.add(type), (kind = 'action'));
    if (kind === 'centered' && p.getAttribute('Alignment') !== 'Center') kind = 'action';
    let text = '';
    const marks: NonNullable<Line['marks']> = [];
    for (const run of p.querySelectorAll(':scope > Text')) {
      const part = run.textContent ?? '';
      const style = run.getAttribute('Style') ?? '';
      for (const [k, name] of Object.entries(STYLE)) if (style.includes(name)) marks.push([text.length, text.length + part.length, k as MarkKind]);
      text += part;
    }
    if (p.getAttribute('StartsNewPage') === 'Yes') lines.push({ type: 'pagebreak', text: '' });
    const line: Line = { type: kind, text };
    if (marks.length) line.marks = marks;
    const num = p.getAttribute('Number');
    if (num && kind === 'scene') line.num = num;
    if (dual) line.dual = true;
    lines.push(line);
  };
  for (const p of content.querySelectorAll(':scope > Paragraph')) {
    const dual = p.querySelector(':scope > DualDialogue');
    if (!dual) read(p);
    else {
      let speaker = 0;
      for (const q of dual.querySelectorAll(':scope > Paragraph')) {
        const isSpeaker = q.getAttribute('Type') === 'Character';
        read(q, isSpeaker && ++speaker === 2);
      }
    }
  }
  const title = emptyTitle();
  title.title = xml.querySelector('TitlePage Paragraph Text')?.textContent?.trim() ?? '';
  return { lines, title, unknown: [...unknown] };
}

export interface RenderOptions extends LayoutOptions { watermark?: string; changedOnly?: boolean; title?: boolean }

export function pagesFor(script: Script, options: RenderOptions = {}): { pages: { rows: Row[]; label: string }[]; layout: Layout } {
  const result = layout(script, options);
  let pages: { rows: Row[]; label: string; revised?: boolean }[] = result.pages;
  if (options.changedOnly) pages = result.pages.filter((p) => p.revised);
  const front = options.title === false || options.changedOnly || options.onlyScenes ? [] : titleRows(script, options);
  return { pages: front.length ? [{ rows: front, label: '' }, ...pages] : pages, layout: result };
}

export function pagesHtml(script: Script, options: RenderOptions = {}): string {
  const [w, h] = PAPER[script.template.paper];
  return pagesFor(script, options).pages
    .map((page) => {
      const rows = page.rows.map((row) => {
        const text = runs(row.text, row.marks)
          .map((r) => {
            let out = escapeXml(r.text);
            for (const [k, tag] of [['b', 'b'], ['i', 'i'], ['u', 'u']] as const) if (r.kinds.has(k)) out = `<${tag}>${out}</${tag}>`;
            return out;
          })
          .join('');
        return `<div class="row${row.highlight ? ' hl' : ''}" style="left:${row.x / 10}in;top:${row.y / 6}in">${text}</div>`;
      });
      const mark = options.watermark ? `<div class="watermark">${escapeXml(options.watermark)}</div>` : '';
      return `<section class="paper" style="width:${w}in;height:${h}in">${mark}${rows.join('')}</section>`;
    })
    .join('');
}

export const PAGE_CSS = `.paper{position:relative;background:#fff;color:#000;overflow:hidden;font:12pt/12pt "Courier Prime","Courier New",monospace;font-variant-ligatures:none}
.paper .row{position:absolute;white-space:pre}.paper .row.hl{background:#ddd}
.paper .watermark{position:absolute;inset:0;display:grid;place-items:center;font-size:54pt;color:#0002;transform:rotate(-45deg);white-space:nowrap}`;

export function toHtml(script: Script, options: RenderOptions = {}): string {
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>${escapeXml(script.title.title || 'Screenplay')}</title>
<style>body{margin:0;background:#ccc}.paper{margin:16px auto}@media print{body{background:#fff}.paper{margin:0;break-after:page}}@page{margin:0}
${PAGE_CSS}</style></head><body>${pagesHtml(script, options)}</body></html>\n`;
}

export function toText(script: Script, options: RenderOptions = {}): string {
  return pagesFor(script, options)
    .pages.map((page) => {
      const grid: string[] = [];
      for (const row of [...page.rows].sort((a, b) => a.y - b.y || a.x - b.x)) {
        const line = grid[row.y] ?? '';
        // the left margin of a printed page is 1in; drop it in the text file
        const x = Math.max(0, row.x - 10);
        grid[row.y] = line.padEnd(x) + row.text + line.slice(x + row.text.length);
      }
      return Array.from(grid, (l) => (l ?? '').trimEnd()).join('\n').replace(/^\n+/, '');
    })
    .join('\n\f\n') + '\n';
}

// ---- DOCX: a zip of three XML files, stored without compression ----
const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = (data: Uint8Array) => (data.reduce((c, b) => CRC[(c ^ b) & 255] ^ (c >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;

export function zip(files: [string, string][]): Uint8Array {
  const out: number[] = [];
  const central: number[] = [];
  const le = (to: number[], value: number, bytes: number) => {
    for (let i = 0; i < bytes; i++) to.push((value >>> (8 * i)) & 255);
  };
  const encoder = new TextEncoder();
  for (const [name, content] of files) {
    const data = encoder.encode(content);
    const nameBytes = encoder.encode(name);
    const offset = out.length;
    const common = (to: number[]) => {
      le(to, 20, 2); le(to, 0, 2); le(to, 0, 2); le(to, 0, 2); le(to, 0x21, 2);
      le(to, crc32(data), 4); le(to, data.length, 4); le(to, data.length, 4); le(to, nameBytes.length, 2); le(to, 0, 2);
    };
    le(out, 0x04034b50, 4);
    common(out);
    nameBytes.forEach((b) => out.push(b));
    data.forEach((b) => out.push(b));
    le(central, 0x02014b50, 4);
    le(central, 20, 2);
    common(central);
    le(central, 0, 2); le(central, 0, 2); le(central, 0, 2); le(central, 0, 4); le(central, offset, 4);
    nameBytes.forEach((b) => central.push(b));
  }
  const start = out.length;
  central.forEach((b) => out.push(b));
  le(out, 0x06054b50, 4); le(out, 0, 2); le(out, 0, 2); le(out, files.length, 2); le(out, files.length, 2);
  le(out, central.length, 4); le(out, start, 4); le(out, 0, 2);
  return new Uint8Array(out);
}

export function toDocx(script: Script, options: { anonymous?: boolean } = {}): Uint8Array {
  const t = script.template;
  const twips = (inches: number) => Math.round(inches * 1440);
  const [w, h] = PAPER[t.paper];
  const right = w - 1;
  const paragraph = (text: string, marks: Line['marks'], props: string) =>
    `<w:p><w:pPr>${props}</w:pPr>${runs(text, marks)
      .map((r) => `<w:r><w:rPr>${r.kinds.has('b') ? '<w:b/>' : ''}${r.kinds.has('i') ? '<w:i/>' : ''}${r.kinds.has('u') ? '<w:u w:val="single"/>' : ''}</w:rPr><w:t xml:space="preserve">${escapeXml(r.text)}</w:t></w:r>`)
      .join('')}</w:p>`;
  const title = script.title;
  const front = [title.title.toUpperCase(), '', options.anonymous ? '' : title.author && title.credit, options.anonymous ? '' : title.author, title.source, title.draft, options.anonymous ? '' : title.contact]
    .filter((v, i) => v || i === 1)
    .flatMap((v) => v.split('\n'))
    .map((v) => paragraph(v, [], '<w:jc w:val="center"/>'));
  if (title.title) front.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
  else front.length = 0;
  let newPage = false;
  let omitted = false;
  const body = script.lines.flatMap((line) => {
    if (line.type === 'scene' || line.type === 'newact') omitted = !!line.omitted;
    else if (omitted) return [];
    if (line.type === 'pagebreak') return (newPage = true), [];
    if (HIDDEN.includes(line.type)) return [];
    const s = t.elements[line.type];
    const props = [
      `<w:pStyle w:val="${line.type}"/>`,
      newPage ? '<w:pageBreakBefore/>' : '',
      `<w:spacing w:before="${s.before * 240}" w:after="0" w:line="${240 * (s.spacing ?? 1)}" w:lineRule="exact"/>`,
      `<w:ind w:left="${twips(s.left - 1.5)}" w:right="${Math.max(0, twips(right - s.left - s.width))}"/>`,
      s.align ? `<w:jc w:val="${s.align}"/>` : '',
    ].join('');
    newPage = false;
    const marks = [...(line.marks ?? [])];
    for (const [kind, on] of [['b', s.bold], ['i', s.italic], ['u', s.underline]] as const) if (on) marks.push([0, line.text.length, kind]);
    const text = line.type === 'scene' && line.omitted ? 'OMITTED' : s.caps ? line.text.toUpperCase() : line.text;
    return [paragraph(text, marks, props)];
  });
  const styles = Object.keys(t.elements)
    .map((id) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${id}"/></w:style>`)
    .join('');
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  return zip([
    ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['word/styles.xml', `${head}<w:styles ${ns}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Courier Prime" w:hAnsi="Courier Prime" w:cs="Courier New"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults>${styles}</w:styles>`],
    ['word/document.xml', `${head}<w:document ${ns}><w:body>${front.join('')}${body.join('')}<w:sectPr><w:pgSz w:w="${twips(w)}" w:h="${twips(h)}"/><w:pgMar w:top="${twips(t.top)}" w:bottom="${twips(t.bottom)}" w:left="2160" w:right="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ]);
}
