<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { baseKeymap, chainCommands } from 'prosemirror-commands';
  import { closeHistory, history, redo, undo } from 'prosemirror-history';
  import { keymap } from 'prosemirror-keymap';
  import type { Node } from 'prosemirror-model';
  import { EditorState, Plugin, type Command } from 'prosemirror-state';
  import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
  import { onMount, tick } from 'svelte';
  import { autoScene, enter, pasteLines, setType, tab } from './commands';
  import { ELEMENTS, LABELS, type Element } from './schema';
  import { emptyDoc, fromJSON, toJSON } from './script';

  // left edge of each ruler button, inches from the paper's left edge
  const RULER: [Element, number][] = [
    ['scene', 1.5], ['action', 2.02], ['dialogue', 2.65], ['paren', 3.45], ['character', 4.1], ['transition', 6.3],
  ];

  let host: HTMLElement;
  let view: EditorView | undefined;
  let current: Element = $state('scene');
  let scene = $state('');
  let savedAt = $state('—');
  let problem = $state('');
  let theme = $state(document.documentElement.dataset.theme as 'dark' | 'light');
  let pop: { x: number; y: number } | null = $state(null);
  let popEl: HTMLElement | undefined = $state();

  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!view || !dirty) return true;
    dirty = false;
    try {
      await invoke('save', { data: toJSON(view.state.doc) });
      savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
      problem = '';
      return true;
    } catch (e) {
      dirty = true;
      problem = `Not saved: ${e}. Trying again.`;
      schedule();
      return false;
    }
  }
  // not reset on each key, so steady typing still saves every 2 s
  const schedule = () => (timer ??= setTimeout(flush, 2000));

  function refresh(state: EditorState) {
    const at = state.selection.$from;
    current = at.parent.attrs.type;
    scene = '';
    for (let i = at.index(0); i >= 0 && !scene; i--) {
      const line = state.doc.child(i);
      if (line.attrs.type === 'scene') scene = line.textContent;
    }
  }

  async function openPicker(x: number, y: number) {
    pop = { x: Math.min(x, innerWidth - 210), y: Math.min(y, innerHeight - 220) };
    await tick();
    popEl?.querySelector<HTMLElement>(`[data-e=${current}]`)?.focus();
  }

  function pick(type: Element) {
    pop = null;
    if (!view) return;
    setType(type)(view.state, view.dispatch);
    view.focus();
  }

  function popKey(e: KeyboardEvent) {
    const items = [...popEl!.querySelectorAll('button')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = { ArrowDown: 1, ArrowUp: -1, Tab: e.shiftKey ? -1 : 1 }[e.key];
    if (step) items[(at + step + items.length) % items.length].focus();
    else if (e.key === 'Escape') (pop = null), view?.focus();
    else if (ELEMENTS[+e.key - 1]) pick(ELEMENTS[+e.key - 1]);
    else return;
    e.preventDefault();
  }

  const picker: Command = (_state, _dispatch, v) => {
    const at = v!.coordsAtPos(v!.state.selection.from);
    openPicker(at.left, at.bottom + 4);
    return true;
  };

  const currentLine = new Plugin({
    props: {
      decorations({ doc, selection }) {
        const at = selection.$from;
        const pos = at.before(1);
        return DecorationSet.create(doc, [Decoration.node(pos, pos + at.parent.nodeSize, { class: 'cur' })]);
      },
    },
  });

  function makeState(doc: Node) {
    return EditorState.create({
      doc,
      plugins: [
        history(),
        keymap({
          Enter: chainCommands(enter, picker),
          Tab: tab,
          // lets keyboard users Tab out of the page
          Escape: (_s, _d, v) => ((v!.dom as HTMLElement).blur(), true),
          'Mod-z': undo,
          'Mod-y': redo,
          'Mod-Shift-z': redo,
          ...Object.fromEntries(ELEMENTS.map((e, i) => [`Mod-${i + 1}`, setType(e)])),
        }),
        keymap(baseKeymap),
        autoScene,
        currentLine,
      ],
    });
  }

  function setTheme(next: 'dark' | 'light') {
    theme = next;
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
    getCurrentWindow().setTheme(next);
  }

  onMount(() => {
    let unlisten: (() => void) | undefined;
    (async () => {
      let doc = emptyDoc();
      let writable = true;
      try {
        const data = await invoke<string | null>('load');
        if (data !== null) doc = fromJSON(data);
      } catch (e) {
        // never overwrite a script we could not read
        writable = false;
        problem = `Your script could not be opened, so nothing will be changed or saved: ${e}`;
      }
      view = new EditorView(host, {
        state: makeState(doc),
        editable: () => writable,
        attributes: { 'aria-label': 'Screenplay', spellcheck: 'true' },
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
            if (!line || e.clientX >= line.getBoundingClientRect().left) return false;
            e.preventDefault();
            openPicker(e.clientX, e.clientY);
            return true;
          },
        },
        dispatchTransaction(tr) {
          view!.updateState(view!.state.apply(tr));
          refresh(view!.state);
          if (tr.docChanged && writable) (dirty = true), schedule();
        },
      });
      refresh(view.state);
      view.focus();
      getCurrentWindow().setTheme(theme);
      unlisten = await getCurrentWindow().onCloseRequested(async (event) => {
        if (!(await flush()) && !confirm('Your latest changes could not be saved. Close anyway?')) event.preventDefault();
      });
    })();
    return () => (unlisten?.(), view?.destroy());
  });
</script>

<!-- a reload would skip the save on close and lose the last keystrokes -->
<svelte:window
  onkeydown={(e) => (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) && e.preventDefault()}
  onpointerdown={(e) => pop && !popEl?.contains(e.target as globalThis.Node) && (pop = null)} />

<header class="slate">
  <div class="scenename"><small>SCENE</small><b>{scene || '—'}</b></div>
  <div><small>ELEMENT</small><b>{LABELS[current]}</b></div>
  <span class="grow"></span>
  <div><small>SAVED</small><b>{savedAt}</b></div>
  <button onclick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
    <small>THEME</small><b>{theme === 'dark' ? 'Light' : 'Dark'}</b>
  </button>
</header>
{#if problem}<div class="problem" role="alert">{problem}</div>{/if}
<main class="view">
  <div class="sheet">
    <div class="ruler" role="toolbar" aria-label="Elements">
      {#each RULER as [type, x]}
        <button style="left:{x}in" aria-pressed={current === type} onclick={() => pick(type)} title="Ctrl+{ELEMENTS.indexOf(type) + 1}">
          {type === 'paren' ? 'Paren' : LABELS[type]}
        </button>
      {/each}
    </div>
    <article class="page" bind:this={host}></article>
  </div>
</main>
{#if pop}
  <div class="pop" role="menu" tabindex="-1" aria-label="Element" bind:this={popEl} onkeydown={popKey} style="left:{pop.x}px;top:{pop.y}px">
    {#each ELEMENTS as type, i}
      <button role="menuitem" data-e={type} onclick={() => pick(type)}>{LABELS[type]}<kbd>{i + 1}</kbd></button>
    {/each}
  </div>
{/if}
