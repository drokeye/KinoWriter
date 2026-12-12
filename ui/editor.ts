// The ProseMirror side: typing flow, autocomplete, page breaks, scene numbers, revision marks.
import { baseKeymap, chainCommands, toggleMark } from 'prosemirror-commands';
import { closeHistory, history, redo, undo } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { EditorState, Plugin, PluginKey, Selection, TextSelection, type Command, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { autoScene, enter, pasteLines, setType, tab } from './commands';
import type { Layout } from './layout';
import type { Line, Template } from './model';
import { schema } from './schema';
import { docToLines, linesToDoc } from './script';
import { characters, locations, times } from './tools';

const TRANSITIONS = ['CUT TO:', 'DISSOLVE TO:', 'SMASH CUT TO:', 'MATCH CUT TO:', 'FADE TO BLACK.', 'FADE OUT.', 'FADE IN:'];
const EXTENSIONS = ['(V.O.)', '(O.S.)', "(CONT'D)", '(O.C.)', '(INTO PHONE)'];
const TIMES = ['DAY', 'NIGHT', 'MORNING', 'EVENING', 'CONTINUOUS', 'LATER', 'DAWN', 'DUSK'];
const PREFIXES = ['INT. ', 'EXT. ', 'INT./EXT. '];

/** What could finish the line being typed. `from` is where the suggestion replaces. */
export function suggest(lines: Line[], index: number): { from: number; items: string[] } {
  const line = lines[index];
  const text = line.text.toUpperCase();
  const others = lines.filter((_, i) => i !== index);
  let from = 0;
  let pool: string[] = [];
  if (line.type === 'character') {
    const paren = text.indexOf('(');
    if (paren >= 0) (from = paren), (pool = EXTENSIONS);
    else pool = characters(others);
  } else if (line.type === 'transition') pool = TRANSITIONS;
  else if (line.type === 'scene') {
    const time = text.lastIndexOf(' - ');
    const prefix = /^(INT\.?\/EXT\.|INT\.|EXT\.|I\/E\.?|EST\.)\s+/.exec(text);
    if (time >= 0) (from = time + 3), (pool = [...new Set([...times(others), ...TIMES])]);
    else if (prefix) (from = prefix[0].length), (pool = locations(others));
    else pool = PREFIXES;
  }
  const typed = text.slice(from);
  if (!text) return { from, items: [] };
  return { from, items: pool.filter((p) => p.startsWith(typed) && p !== typed && p.trimEnd() !== typed).slice(0, 6) };
}

export interface EditorHooks {
  changed(): void;
  moved(): void;
  picker(x: number, y: number): void;
  revision(): number;
  scriptLines(): Line[];
}

const pagination = new PluginKey<DecorationSet>('pagination');

function breakWidget(b: Layout['breaks'][number]) {
  const el = document.createElement('span');
  el.className = 'break';
  el.contentEditable = 'false';
  const part = (cls: string, text: string) => {
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = text;
    el.append(span);
  };
  if (b.more) part('more', '(MORE)');
  part('rule', `page ${b.label}`);
  if (b.contd) part('contd', `${b.contd} (CONT'D)`);
  return el;
}

/** Shows where the pages of `layout` fall, and the scene numbers. */
export function paginate(view: EditorView, layout: Layout, numbers: boolean) {
  const starts: number[] = [];
  view.state.doc.forEach((_node, pos) => starts.push(pos));
  const decorations: Decoration[] = [];
  for (const b of layout.breaks) {
    const node = view.state.doc.maybeChild(b.line);
    if (!node) continue;
    const pos = b.from ? starts[b.line] + 1 + Math.min(b.from, node.content.size) : starts[b.line];
    decorations.push(Decoration.widget(pos, () => breakWidget(b), { side: -1, key: `${b.label}-${b.line}-${b.from}-${b.contd ?? ''}` }));
  }
  if (numbers)
    for (const scene of layout.scenes) {
      const node = view.state.doc.maybeChild(scene.line);
      if (node) decorations.push(Decoration.node(starts[scene.line], starts[scene.line] + node.nodeSize, { 'data-num': scene.number }));
    }
  view.dispatch(view.state.tr.setMeta(pagination, DecorationSet.create(view.state.doc, decorations)).setMeta('addToHistory', false));
}

export function createEditor(host: HTMLElement, hooks: EditorHooks) {
  const menu = document.createElement('div');
  menu.className = 'suggest';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;
  document.body.append(menu);
  let found: { from: number; items: string[]; at: number } = { from: 0, items: [], at: 0 };
  let dismissed = '';

  const close = () => ((menu.hidden = true), (found.items = []));

  function accept(view: EditorView, item = found.items[found.at]) {
    const { $from } = view.state.selection;
    const start = $from.start() + found.from;
    close();
    view.dispatch(view.state.tr.insertText(item, start, $from.end()));
    view.focus();
  }

  function draw(view: EditorView) {
    menu.replaceChildren(
      ...found.items.map((item, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = item;
        b.setAttribute('role', 'option');
        b.setAttribute('aria-selected', String(i === found.at));
        b.onmousedown = (e) => (e.preventDefault(), accept(view, item));
        return b;
      }),
    );
    const at = view.coordsAtPos(view.state.selection.from);
    menu.style.left = `${Math.min(at.left, innerWidth - 240)}px`;
    menu.style.top = `${Math.min(at.bottom + 4, innerHeight - 200)}px`;
    menu.hidden = false;
  }

  function complete(view: EditorView) {
    const { selection, doc } = view.state;
    const { $from } = selection;
    // only while typing at the end of a line
    if (!selection.empty || $from.parentOffset !== $from.parent.content.size || view.composing) return close();
    const index = $from.index(0);
    const lines = hooks.scriptLines();
    const current: Line = { type: $from.parent.attrs.type, text: $from.parent.textContent };
    const all = lines.length === doc.childCount ? [...lines] : docToLines(doc);
    all[index] = current;
    const next = suggest(all, index);
    if (!next.items.length || dismissed === current.text) return close();
    found = { ...next, at: 0 };
    draw(view);
  }

  const move = (step: number): Command => (_s, _d, view) => {
    if (menu.hidden) return false;
    found.at = (found.at + step + found.items.length) % found.items.length;
    draw(view!);
    return true;
  };
  const take: Command = (_s, _d, view) => (menu.hidden ? false : (accept(view!), true));
  const openPicker: Command = (_s, _d, view) => {
    const at = view!.coordsAtPos(view!.state.selection.from);
    hooks.picker(at.left, at.bottom + 4);
    return true;
  };

  const marks = new Plugin<DecorationSet>({
    key: pagination,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, set) => tr.getMeta(pagination) ?? set.map(tr.mapping, tr.doc),
    },
    props: {
      decorations(state) {
        return pagination.getState(state);
      },
    },
  });
  const currentLine = new Plugin({
    props: {
      decorations({ doc, selection }) {
        const at = selection.$from;
        if (!at.depth) return null;
        const pos = at.before(1);
        return DecorationSet.create(doc, [Decoration.node(pos, pos + at.parent.nodeSize, { class: 'cur' })]);
      },
    },
  });
  // lines edited while revising carry the set's number
  const revise = new Plugin({
    appendTransaction(trs, _old, state) {
      const set = hooks.revision();
      if (!set || trs.some((t) => t.getMeta('load') || t.getMeta('history$'))) return null;
      const changed: [number, number][] = [];
      trs.forEach((t) =>
        t.mapping.maps.forEach((map, i) => map.forEach((_a, _b, from, to) => {
          const rest = t.mapping.slice(i + 1);
          changed.push([rest.map(from, -1), rest.map(to, 1)]);
        })),
      );
      if (!changed.length) return null;
      let tr: Transaction | null = null;
      for (const [from, to] of changed)
        state.doc.nodesBetween(from, Math.min(to, state.doc.content.size), (node, pos) => {
          if (node.type === schema.nodes.line && node.attrs.rev !== set)
            tr = (tr ?? state.tr).setNodeMarkup(pos, undefined, { ...node.attrs, rev: set });
          return false;
        });
      return tr;
    },
  });

  const plugins = () => [
    history(),
    keymap({
      ArrowDown: move(1),
      ArrowUp: move(-1),
      Tab: chainCommands(take, tab),
      // accept, then carry on to the next element
      Enter: (state, dispatch, view) => {
        if (!menu.hidden) accept(view!);
        return chainCommands(enter, openPicker)(view!.state, dispatch, view);
      },
      Escape: (_s, _d, view) => {
        if (!menu.hidden) return (dismissed = view!.state.selection.$from.parent.textContent), close(), true;
        (view!.dom as HTMLElement).blur(); // lets keyboard users Tab out of the page
        return true;
      },
      'Mod-z': undo,
      'Mod-y': redo,
      'Mod-Shift-z': redo,
    }),
    keymap(baseKeymap),
    autoScene,
    revise,
    marks,
    currentLine,
  ];

  let writable = true;
  const view: EditorView = new EditorView(host, {
    state: EditorState.create({ schema, plugins: plugins() }),
    editable: () => writable,
    attributes: { 'aria-label': 'Screenplay' },
    clipboardTextParser: (text) => pasteLines(text),
    // other apps' HTML runs lines together (Word, browsers), so take their plain text
    handlePaste(v, e) {
      const text = e.clipboardData?.getData('text/plain');
      if (!text || e.clipboardData!.getData('text/html').includes('data-t=')) return false;
      v.dispatch(closeHistory(v.state.tr).replaceSelection(pasteLines(text)).scrollIntoView());
      return true;
    },
    handleDOMEvents: {
      // the element pill sits left of the current line
      mousedown(_v, e) {
        const line = (e.target as HTMLElement).closest?.('p.cur');
        close();
        if (!line || e.clientX >= line.getBoundingClientRect().left) return false;
        e.preventDefault();
        hooks.picker(e.clientX, e.clientY);
        return true;
      },
      blur: () => (close(), false),
    },
    dispatchTransaction(tr) {
      view.updateState(view.state.apply(tr));
      if (tr.docChanged && !tr.getMeta('load')) {
        hooks.changed();
        complete(view);
      } else if (tr.selectionSet) close();
      hooks.moved();
    },
  });

  const starts = () => {
    const out: number[] = [];
    view.state.doc.forEach((_n, pos) => out.push(pos));
    return out;
  };

  return {
    view,
    /** a freshly opened script: new history, no unsaved change */
    load(lines: Line[], canWrite = true) {
      writable = canWrite;
      close();
      const doc = linesToDoc(lines);
      view.updateState(EditorState.create({ doc, plugins: plugins(), selection: Selection.atEnd(doc) }));
      hooks.moved();
    },
    lines: () => docToLines(view.state.doc),
    /** replace everything as one undoable step */
    setLines(lines: Line[]) {
      const at = view.state.selection.from;
      const tr = closeHistory(view.state.tr).replaceWith(0, view.state.doc.content.size, linesToDoc(lines).content);
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at, tr.doc.content.size))));
      view.dispatch(tr.setMeta('load', true));
      hooks.changed();
    },
    select(line: number, from = 0, to = from) {
      const start = starts()[Math.max(0, Math.min(line, view.state.doc.childCount - 1))] + 1;
      const size = view.state.doc.content.size;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.min(start + from, size), Math.min(start + to, size))).scrollIntoView());
      view.focus();
      const node = view.domAtPos(view.state.selection.from).node;
      (node instanceof HTMLElement ? node : node.parentElement)?.scrollIntoView({ block: 'center' });
    },
    current: () => ({ line: view.state.selection.$from.index(0), at: view.state.selection.$from.parentOffset, type: view.state.selection.$from.parent.attrs.type }),
    attrs(attrs: Record<string, unknown>, line = view.state.selection.$from.index(0)) {
      const node = view.state.doc.child(line);
      view.dispatch(view.state.tr.setNodeMarkup(starts()[line], undefined, { ...node.attrs, ...attrs }));
    },
    run(command: Command) {
      command(view.state, view.dispatch, view);
      view.focus();
    },
    setType(type: Parameters<typeof setType>[0]) {
      this.run(setType(type));
    },
    mark(name: 'bold' | 'italic' | 'underline') {
      this.run(toggleMark(schema.marks[name]));
    },
    undo() {
      this.run(undo);
    },
    redo() {
      this.run(redo);
    },
    destroy() {
      menu.remove();
      view.destroy();
    },
  };
}

export type Editor = ReturnType<typeof createEditor>;

/** screen styles that follow the script's template */
export function templateCss(t: Template): string {
  const rules = Object.entries(t.elements).map(([type, s]) => {
    const css = [
      `margin:${s.before * 12}pt 0 0 ${s.left - 1.5}in`,
      `width:${Math.round(s.width * 10)}ch`,
      `text-align:${s.align ?? 'left'}`,
      s.caps ? 'text-transform:uppercase' : '',
      s.bold ? 'font-weight:700' : '',
      s.italic ? 'font-style:italic' : '',
      s.underline ? 'text-decoration:underline' : '',
      s.spacing ? `line-height:${s.spacing * 12}pt` : '',
    ];
    return `.page p.${type}{${css.filter(Boolean).join(';')}}`;
  });
  return `${rules.join('\n')}\n.page p:first-child{margin-top:0}\n.page .ProseMirror{padding-top:${t.top}in;padding-bottom:${t.bottom}in}`;
}
