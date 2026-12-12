// Everything about the open script and the writer's preferences.
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useTemplate } from './commands';
import { paginate, templateCss, type Editor } from './editor';
import { pagesHtml, type RenderOptions } from './formats';
import { layout, PAPER, type Layout } from './layout';
import { LABELS, type Element, type Line, type Script, type Template } from './model';
import { newScript, parseScript, serialize } from './script';
import { countWords, markRevised } from './tools';

export interface ProjectInfo { name: string; archived: boolean; scripts: { name: string; modified: number }[] }

export const ui = $state({
  screen: 'library' as 'library' | 'script',
  view: 'script' as 'script' | 'title' | 'notes' | 'cards',
  dialog: '' as string,
  focus: false,
  split: false,
  problem: '',
  toast: '',
  savedAt: '—',
});

export const prefs = $state({
  theme: 'dark' as 'dark' | 'light',
  zoom: 1,
  spellcheck: true,
  shortcuts: {} as Record<string, string>,
  discord: { enabled: false, preset: 'private', line1: 'Writing a screenplay', line2: '' },
  templates: [] as Template[],
  /** words written per day */
  days: {} as Record<string, number>,
  /** "never show this again" on the unsaved-changes prompt */
  quitWithoutAsking: false,
  last: null as { project: string; script: string } | null,
});

export const doc = $state({
  project: '',
  name: '',
  /** the script without its lines, which live in the editor */
  meta: newScript() as Script,
  lines: [] as Line[],
  layout: null as Layout | null,
  current: { line: 0, at: 0, type: 'scene' as Element },
  writable: true,
});

let editor: Editor | undefined;
export const setEditor = (e: Editor) => (editor = e);
export const getEditor = () => editor!;

let modified: number | undefined;
let dirty = false;
let saving: Promise<boolean> = Promise.resolve(true);
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pageTimer: ReturnType<typeof setTimeout> | undefined;
let lastSnapshot = 0;
let words = 0;

/** the page the cursor is on */
export const currentPage = () => {
  const { line, at } = doc.current;
  const passed = doc.layout?.breaks.filter((b) => b.line < line || (b.line === line && b.from <= at));
  return passed?.at(-1)?.label ?? doc.layout?.pages[0]?.label ?? '1';
};
export const script = (): Script => ({ ...$state.snapshot(doc.meta), lines: editor!.lines() }) as Script;
const today = () => new Date().toLocaleDateString('sv');

export function toast(message: string) {
  ui.toast = message;
  setTimeout(() => ui.toast === message && (ui.toast = ''), 5000);
}

// ---- preferences ----
export async function loadPrefs() {
  try {
    const saved = await invoke<string | null>('settings_load');
    if (saved) Object.assign(prefs, JSON.parse(saved));
  } catch {
    // a damaged settings file only loses preferences
  }
  applyTheme();
}
export function savePrefs() {
  return invoke<void>('settings_save', { data: JSON.stringify($state.snapshot(prefs)) }).catch((e) => toast(`Settings were not saved: ${e}`));
}
export function applyTheme() {
  document.documentElement.dataset.theme = prefs.theme;
  localStorage.setItem('theme', prefs.theme);
  getCurrentWindow().setTheme(prefs.theme);
}

// ---- pages ----
export function refresh() {
  clearTimeout(pageTimer);
  if (!editor || ui.screen !== 'script') return;
  doc.lines = editor.lines();
  const current = { ...$state.snapshot(doc.meta), lines: doc.lines } as Script;
  doc.layout = layout(current);
  paginate(editor.view, doc.layout, current.settings.sceneNumbers !== 'none');
  tellDiscord();
}

export function useMeta() {
  useTemplate($state.snapshot(doc.meta.template) as Template);
  let style = document.getElementById('template');
  if (!style) {
    style = document.createElement('style');
    style.id = 'template';
    document.head.append(style);
  }
  style.textContent = templateCss(doc.meta.template);
}

/** call after changing anything in doc.meta */
export function metaChanged() {
  useMeta();
  markDirty();
  refresh();
}

export function markDirty() {
  if (!doc.writable) return;
  dirty = true;
  // not reset on each key, so steady typing still saves every 2 s
  saveTimer ??= setTimeout(flush, 2000);
}

export const unsaved = () => dirty;

export function edited() {
  markDirty();
  clearTimeout(pageTimer);
  pageTimer = setTimeout(refresh, 200);
}

export function moved() {
  if (editor) doc.current = editor.current();
}

export function jump(line: number, from = 0, to = from) {
  ui.view = 'script';
  setTimeout(() => editor?.select(line, from, to));
}

export function setLines(lines: Line[]) {
  editor!.setLines(markRevised(editor!.lines(), lines, doc.meta.settings.revision));
  refresh();
}

// ---- saving ----
export function flush(): Promise<boolean> {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  return (saving = saving.then(write));
}

async function write(): Promise<boolean> {
  if (!dirty || !doc.writable || !editor) return true;
  dirty = false;
  const data = serialize(script());
  const target = { project: doc.project, script: doc.name };
  try {
    const saved = await invoke<{ modified: number; warning: string | null }>('save', { ...target, data, expected: modified ?? null });
    modified = saved.modified;
    ui.savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    ui.problem = saved.warning ?? '';
    countDay();
    if (Date.now() - lastSnapshot > 600_000) await snapshot('', data);
    return true;
  } catch (e) {
    dirty = true;
    if (e === 'conflict') ui.dialog = 'conflict';
    else {
      ui.problem = `Not saved: ${e}. Trying again.`;
      markDirty();
    }
    return false;
  }
}

function countDay() {
  const now = countWords(doc.lines);
  if (now !== words) {
    prefs.days[today()] = (prefs.days[today()] ?? 0) + now - words;
    words = now;
    savePrefs();
  }
}

export async function snapshot(label = '', data?: string) {
  if (!doc.name) return;
  lastSnapshot = Date.now();
  await invoke('snapshot', { project: doc.project, script: doc.name, data: data ?? serialize(script()), label }).catch((e) =>
    toast(`No snapshot was taken: ${e}`),
  );
}

/** the file changed outside the app: keep one side, and keep the other in history */
export async function resolveConflict(keepMine: boolean) {
  const theirs = await invoke<{ data: string; modified: number }>('open', { project: doc.project, script: doc.name });
  await snapshot('', keepMine ? theirs.data : undefined);
  ui.dialog = '';
  if (keepMine) {
    modified = theirs.modified;
    dirty = true;
    await flush();
  } else {
    dirty = false;
    await openScript(doc.project, doc.name);
  }
}

// ---- opening ----
export async function openScript(project: string, name: string) {
  if (dirty && !(await flush())) return;
  try {
    const opened = await invoke<{ data: string; modified: number }>('open', { project, script: name });
    const parsed = parseScript(opened.data);
    modified = opened.modified;
    dirty = false;
    doc.project = project;
    doc.name = name;
    doc.meta = { ...parsed, lines: [] };
    doc.writable = true;
    ui.screen = 'script';
    ui.view = 'script';
    ui.problem = '';
    ui.savedAt = '—';
    useMeta();
    editor!.load(parsed.lines);
    words = countWords(parsed.lines);
    refresh();
    prefs.last = { project, script: name };
    savePrefs();
    await snapshot('', opened.data);
    setTimeout(() => editor!.view.focus());
  } catch (e) {
    // the file is left exactly as it is
    ui.screen = 'library';
    ui.problem = `"${name}" could not be opened and has not been changed: ${e}`;
  }
}

export async function createScript(project: string, name: string, content: Script) {
  await invoke('create', { project, script: name, data: serialize(content) });
  await openScript(project, name);
}

export async function closeScript() {
  if (ui.screen === 'script') {
    if (!(await flush())) return false;
    await snapshot();
    invoke('discord', { lines: null }).catch(() => {});
  }
  ui.screen = 'library';
  ui.problem = '';
  return true;
}

// ---- printing ----
export async function printScript(options: RenderOptions = {}) {
  const [w, h] = PAPER[doc.meta.template.paper];
  let holder = document.getElementById('print');
  if (!holder) {
    holder = document.createElement('div');
    holder.id = 'print';
    document.body.append(holder);
  }
  holder.innerHTML = `<style>@page{size:${w}in ${h}in;margin:0}</style>${pagesHtml(script(), options)}`;
  await invoke('print').catch((e) => toast(`Could not print: ${e}`));
}

// ---- Discord ----
export const DISCORD_PRESETS: Record<string, [string, string]> = {
  private: ['Writing a screenplay', ''],
  scene: ['Writing {title}', 'Scene {sceneNo}: {scene}'],
  progress: ['Writing {title}', 'Page {page} of {pages}, {words} words'],
};

export function fillVariables(text: string): string {
  const l = doc.layout;
  const before = l?.scenes.filter((s) => s.line <= doc.current.line) ?? [];
  const scene = before.at(-1);
  const values: Record<string, string | number> = {
    title: doc.meta.title.title || doc.name,
    project: doc.project,
    scene: scene?.heading ?? '',
    sceneNo: scene?.number ?? '',
    page: currentPage(),
    pages: l?.pages.length ?? 1,
    words: countWords(doc.lines),
    element: LABELS[doc.current.type],
    draft: doc.meta.title.draft,
    template: doc.meta.template.name,
  };
  return text.replace(/\{(\w+)\}/g, (all, key) => String(values[key] ?? all));
}

export function tellDiscord() {
  const d = prefs.discord;
  const show = d.enabled && ui.screen === 'script' && !doc.meta.settings.hideFromDiscord;
  const [line1, line2] = DISCORD_PRESETS[d.preset] ?? [d.line1, d.line2];
  invoke('discord', { lines: show ? [fillVariables(line1), fillVariables(line2)] : null }).catch(() => {});
}
