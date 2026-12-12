// One table drives the menus and the keyboard, so every shortcut can be changed.
import { ask, confirmed } from './ask.svelte';
import { importFile } from './io';
import { ELEMENTS, LABELS } from './model';
import { closeScript, doc, flush, getEditor, metaChanged, prefs, printScript, savePrefs, script, applyTheme, snapshot, toast, ui, setLines } from './session.svelte';
import { lockPages, lockScenes, startRevision, unlockPages, unlockScenes, sceneRanges } from './tools';
import type { Script } from './model';

export interface Action {
  id: string;
  menu: string;
  label: string;
  key?: string;
  run(): unknown;
  /** works without an open script */
  always?: boolean;
  checked?(): boolean;
}

const view = (v: typeof ui.view) => () => (ui.view = v);
const dialog = (d: string) => () => (ui.dialog = d);
const zoom = (z: number) => () => ((prefs.zoom = Math.min(2, Math.max(0.5, Math.round(z * 10) / 10))), savePrefs());

/** apply a whole-script operation, keeping a snapshot from before it */
async function operate(change: (s: Script) => Script, done: string) {
  await snapshot();
  const next = change(script());
  doc.meta.settings = next.settings;
  setLines(next.lines);
  metaChanged();
  toast(done);
}

async function confirmThen(text: string, change: (s: Script) => Script, done: string) {
  if (await confirmed({ title: 'Are you sure?', text, ok: 'Yes' })) await operate(change, done);
}

export const MENUS = ['File', 'Edit', 'Format', 'View', 'Production', 'Tools', 'Help'];

export const actions = (): Action[] => [
  { menu: 'File', id: 'library', label: 'Library (new, open)…', key: 'Mod+O', run: closeScript, always: true },
  { menu: 'File', id: 'save', label: 'Save now', key: 'Mod+S', run: async () => (await flush()) && toast('Saved') },
  {
    menu: 'File', id: 'draft', label: 'Save a named draft…', run: async () => {
      const name = await ask({ title: 'Name this draft', input: `Draft ${new Date().toLocaleDateString('sv')}`, ok: 'Save' });
      if (name) await snapshot(name), toast('Draft saved in history');
    },
  },
  { menu: 'File', id: 'history', label: 'History and compare…', run: dialog('history') },
  { menu: 'File', id: 'import', label: 'Import…', run: importFile, always: true },
  { menu: 'File', id: 'export', label: 'Export…', key: 'Mod+E', run: dialog('export') },
  { menu: 'File', id: 'print', label: 'Print…', key: 'Mod+P', run: () => printScript() },

  { menu: 'Edit', id: 'undo', label: 'Undo (Ctrl+Z)', run: () => getEditor().undo() },
  { menu: 'Edit', id: 'redo', label: 'Redo (Ctrl+Y)', run: () => getEditor().redo() },
  { menu: 'Edit', id: 'find', label: 'Find and replace…', key: 'Mod+F', run: dialog('find') },
  { menu: 'Edit', id: 'rename', label: 'Rename character or location…', run: dialog('rename') },
  { menu: 'Edit', id: 'goto', label: 'Go to page or scene…', key: 'Mod+G', run: dialog('goto') },

  ...ELEMENTS.map((e, i): Action => ({
    menu: 'Format', id: e, label: LABELS[e], key: i < 9 ? `Mod+${i + 1}` : undefined,
    run: () => getEditor().setType(e), checked: () => doc.current.type === e,
  })),
  { menu: 'Format', id: 'bold', label: 'Bold', key: 'Mod+B', run: () => getEditor().mark('bold') },
  { menu: 'Format', id: 'italic', label: 'Italic', key: 'Mod+I', run: () => getEditor().mark('italic') },
  { menu: 'Format', id: 'underline', label: 'Underline', key: 'Mod+U', run: () => getEditor().mark('underline') },
  {
    menu: 'Format', id: 'dual', label: 'Dual dialogue (beside the speech above)', key: 'Mod+D', run: () => {
      const lines = getEditor().lines();
      let i = doc.current.line;
      while (i > 0 && lines[i].type !== 'character') i--;
      if (lines[i].type === 'character') getEditor().attrs({ dual: lines[i].dual ? null : true }, i);
      else toast('Put the cursor in the second speaker’s lines');
    },
  },
  { menu: 'Format', id: 'template', label: 'Template…', run: dialog('template') },

  { menu: 'View', id: 'script', label: 'Script', run: view('script'), checked: () => ui.view === 'script' },
  { menu: 'View', id: 'title', label: 'Title page', run: view('title'), checked: () => ui.view === 'title' },
  { menu: 'View', id: 'notes', label: 'Notes', run: view('notes'), checked: () => ui.view === 'notes' },
  { menu: 'View', id: 'cards', label: 'Cards and outline', run: view('cards'), checked: () => ui.view === 'cards' },
  { menu: 'View', id: 'split', label: 'Pages beside the script', key: 'Mod+\\', run: () => ((ui.split = !ui.split), (ui.view = 'script')), checked: () => ui.split },
  { menu: 'View', id: 'focus', label: 'Focus mode', key: 'F11', run: () => ((ui.focus = !ui.focus), (ui.view = 'script'), ui.focus && toast('Press Esc to leave focus mode')), checked: () => ui.focus },
  { menu: 'View', id: 'zoomin', label: 'Zoom in', key: 'Mod+=', run: () => zoom(prefs.zoom + 0.1)(), always: true },
  { menu: 'View', id: 'zoomout', label: 'Zoom out', key: 'Mod+-', run: () => zoom(prefs.zoom - 0.1)(), always: true },
  { menu: 'View', id: 'zoom0', label: 'Actual size', key: 'Mod+0', run: zoom(1), always: true },
  { menu: 'View', id: 'theme', label: 'Light or dark', run: () => ((prefs.theme = prefs.theme === 'dark' ? 'light' : 'dark'), applyTheme(), savePrefs()), always: true },
  { menu: 'View', id: 'spell', label: 'Spellcheck', run: () => ((prefs.spellcheck = !prefs.spellcheck), savePrefs()), checked: () => prefs.spellcheck, always: true },

  { menu: 'Production', id: 'numbers', label: 'Scene numbers and locks…', run: dialog('production') },
  { menu: 'Production', id: 'lockscenes', label: 'Lock scene numbers', run: () => confirmThen('Scene numbers will stay fixed; new scenes get letters.', lockScenes, 'Scene numbers locked') },
  { menu: 'Production', id: 'unlockscenes', label: 'Unlock scene numbers', run: () => confirmThen('Every scene will be renumbered.', unlockScenes, 'Scene numbers unlocked') },
  { menu: 'Production', id: 'lockpages', label: 'Lock pages', run: () => confirmThen('Pages keep their numbers; added text goes on A-pages.', lockPages, 'Pages locked') },
  { menu: 'Production', id: 'unlockpages', label: 'Unlock pages', run: () => confirmThen('Pages will flow and renumber again.', unlockPages, 'Pages unlocked') },
  {
    menu: 'Production', id: 'revision', label: 'Start the next revision', run: () =>
      confirmThen('Lines you change from now on are marked with *.', (s) => startRevision(s, new Date().toLocaleDateString('sv')), 'Revision started'),
  },
  {
    menu: 'Production', id: 'endrevision', label: 'Stop marking revisions', run: () =>
      confirmThen('The revision header and marks are hidden.', (s) => ({ ...s, settings: { ...s.settings, revision: 0 } }), 'Revision marking is off'),
  },
  { menu: 'Production', id: 'changed', label: 'Print changed pages only', run: () => (doc.meta.settings.revision ? printScript({ changedOnly: true }) : toast('Start a revision first')) },
  {
    menu: 'Production', id: 'omit', label: 'Omit or restore this scene', run: () => {
      const lines = getEditor().lines();
      const range = sceneRanges(lines).find(([a, b]) => doc.current.line >= a && doc.current.line < b);
      if (range) getEditor().attrs({ omitted: lines[range[0]].omitted ? null : true }, range[0]);
      else toast('Put the cursor inside a scene');
    },
  },

  { menu: 'Tools', id: 'reports', label: 'Reports and goals…', run: dialog('reports') },
  { menu: 'Tools', id: 'discord', label: 'Discord presence…', run: dialog('discord') },
  { menu: 'Tools', id: 'shortcuts', label: 'Keyboard shortcuts…', run: dialog('shortcuts'), always: true },
  { menu: 'Tools', id: 'backup', label: 'Backup folder…', run: dialog('backup'), always: true },

  { menu: 'Help', id: 'guide', label: 'How to write with KinoWriter', run: dialog('guide'), always: true },
  { menu: 'Help', id: 'about', label: 'About', run: dialog('about'), always: true },
];

export const keyOf = (a: Action) => prefs.shortcuts[a.id] ?? a.key ?? '';

export function pressed(e: KeyboardEvent): string {
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return [(e.ctrlKey || e.metaKey) && 'Mod', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}

/** Ctrl on Windows and Linux, ⌘ on a Mac */
export const showKey = (key: string) => key.replace('Mod', navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl');
