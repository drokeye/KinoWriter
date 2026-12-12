// Getting scripts in and out through the system's file dialogs.
import { invoke } from '@tauri-apps/api/core';
import { confirmed } from './ask.svelte';
import { fromFdx, toDocx, toFdx, toHtml, toText, type RenderOptions } from './formats';
import { parseFountain, toFountain } from './fountain';
import { toPdf, unsupported } from './pdf';
import { createScript, doc, script, toast, ui, type ProjectInfo } from './session.svelte';
import { newScript, parseScript, serialize } from './script';

export const FORMATS = { pdf: 'PDF', fountain: 'Fountain', fdx: 'Final Draft (FDX)', docx: 'Word (DOCX)', html: 'Web page (HTML)', txt: 'Plain text', kwr: 'KinoWriter' } as const;
export type Format = keyof typeof FORMATS;

export async function exportScript(format: Format, options: RenderOptions & { anonymous?: boolean }) {
  const s = script();
  const encode = (text: string) => new TextEncoder().encode(text);
  if (format === 'pdf') {
    const missing = unsupported(s);
    if (missing.length && !(await confirmed({ title: 'Some characters cannot go into the PDF', text: `These will print as "?": ${missing.slice(0, 20).join(' ')}`, ok: 'Export anyway' }))) return;
  }
  let bytes: Uint8Array;
  if (format === 'pdf') bytes = toPdf(s, options);
  else if (format === 'docx') bytes = toDocx(s, options);
  else if (format === 'fdx') {
    const out = toFdx(s, options);
    if (out.skipped.length && !(await confirmed({ title: 'Final Draft cannot carry everything', text: `Left out: ${out.skipped.join(', ')}.`, ok: 'Export' }))) return;
    bytes = encode(out.text);
  } else if (format === 'kwr') bytes = encode(serialize(s));
  else bytes = encode({ fountain: toFountain, html: toHtml, txt: toText }[format](s, options));
  const path = await invoke<string | null>('export', { name: doc.meta.title.title.replace(/[<>:"/\\|?*]/g, '') || doc.name, extension: format, bytes: Array.from(bytes) });
  if (path) toast(`Saved ${path}`);
}

/** an imported file always becomes a new script, so nothing existing is touched */
export async function importFile() {
  try {
    const file = await invoke<{ name: string; extension: string; data: string } | null>('import');
    if (!file) return;
    let content = newScript();
    let note = '';
    if (file.extension === 'kwr' || file.extension === 'json') content = parseScript(file.data);
    else if (file.extension === 'fdx') {
      const { lines, title, unknown } = fromFdx(file.data);
      content = { ...content, lines, title };
      if (unknown.length) note = `Brought in as action: ${unknown.join(', ')}`;
    } else {
      const { lines, title } = parseFountain(file.data);
      content = { ...content, lines, title };
    }
    if (!content.lines.length) throw new Error('there is nothing in it');
    const project = ui.screen === 'script' ? doc.project : 'Imported';
    const projects = await invoke<ProjectInfo[]>('list');
    const taken = new Set(projects.find((p) => p.name === project)?.scripts.map((s) => s.name.toLowerCase()));
    const base = file.name.replace(/[<>:"/\\|?*.]/g, ' ').trim().slice(0, 70) || 'Imported';
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    await createScript(project, name, content);
    toast(note || `Imported ${file.name}`);
  } catch (e) {
    ui.problem = `Could not import: ${e instanceof Error ? e.message : e}`;
  }
}
