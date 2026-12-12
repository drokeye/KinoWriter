<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { onMount, tick } from 'svelte';
  import { actions, keyOf, MENUS, pressed, showKey, type Action } from './actions';
  import { ask, asking, confirmed } from './ask.svelte';
  import Dialogs from './Dialogs.svelte';
  import { createEditor } from './editor';
  import { PAGE_CSS, pagesHtml } from './formats';
  import Library from './Library.svelte';
  import logo from './assets/logo.png';
  import { ELEMENTS, LABELS, REVISION_COLORS, type Element } from './model';
  import { currentPage, doc, edited, flush, jump, loadPrefs, moved, openScript, prefs, resolveConflict, savePrefs, script, type ProjectInfo, setEditor, snapshot, ui, unsaved } from './session.svelte';
  import { countWords } from './tools';
  import Views from './Views.svelte';

  const RULER: [Element, number][] = [
    ['scene', 1.5], ['action', 2.02], ['dialogue', 2.65], ['paren', 3.45], ['character', 4.1], ['transition', 6.3],
  ];
  const paperWidth = $derived(doc.meta.template.paper === 'a4' ? 8.27 : 8.5);

  let host: HTMLElement;
  let viewWidth = $state(1200);
  let open = $state('');
  let pop: { x: number; y: number } | null = $state(null);
  let popEl: HTMLElement | undefined = $state();
  let ready = $state(false);

  // the page shrinks to fit a narrow window or a split view
  const fit = $derived(viewWidth ? Math.min(1, Math.max(0.4, (viewWidth - 90) / (paperWidth * 96))) : 1);
  const list = $derived(actions());
  const usable = (a: Action) => a.always || ui.screen === 'script';
  const revision = $derived(REVISION_COLORS[doc.meta.settings.revision]);
  const sceneBefore = $derived(doc.layout?.scenes.filter((s) => s.line <= doc.current.line).at(-1));
  const pageNow = $derived(currentPage());
  const preview = $derived.by(() => (ui.split && doc.layout && doc.lines ? pagesHtml(script()) : ''));
  const total = $derived(doc.layout?.scenes.reduce((n, s) => n + s.rows, 0) || 1);
  const acts = $derived.by(() => {
    const out: { name: string; rows: number }[] = [];
    const starts = doc.lines.flatMap((l, i) => (l.type === 'newact' ? [{ i, name: l.text.toUpperCase() }] : []));
    if (!starts.length) return out;
    for (const [n, a] of starts.entries()) {
      const end = starts[n + 1]?.i ?? Infinity;
      out.push({ name: a.name, rows: doc.layout?.scenes.filter((s) => s.line > a.i && s.line < end).reduce((t, s) => t + s.rows, 0) ?? 0 });
    }
    return out;
  });

  function run(a: Action) {
    open = '';
    if (usable(a)) a.run();
  }

  function onkeydown(e: KeyboardEvent) {
    // a reload would skip the save on close and lose the last keystrokes
    if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) return e.preventDefault();
    if (e.key === 'Escape') {
      if (asking.question) asking.question.done(null);
      else if (ui.dialog && ui.dialog !== 'conflict') ui.dialog = '';
      else if (open || pop) (open = ''), (pop = null);
      else if (ui.focus && !e.defaultPrevented) ui.focus = false;
      return;
    }
    if (asking.question || ui.dialog) return;
    const combo = pressed(e);
    const action = list.find((a) => keyOf(a) === combo);
    if (!action) return;
    e.preventDefault();
    run(action);
  }

  async function openPicker(x: number, y: number) {
    pop = { x: Math.min(x, innerWidth - 210), y: Math.min(y, innerHeight - 340) };
    await tick();
    popEl?.querySelector<HTMLElement>(`[data-e=${doc.current.type}]`)?.focus();
  }
  const PICKS = ELEMENTS.slice(0, 9);
  function pick(type: Element) {
    pop = null;
    editor?.setType(type);
  }
  function arrows(e: KeyboardEvent) {
    const items = [...(e.currentTarget as HTMLElement).querySelectorAll('button')];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    items[(at + step + items.length) % items.length].focus();
    e.preventDefault();
  }
  function popKey(e: KeyboardEvent) {
    if (PICKS[+e.key - 1] && !e.ctrlKey) pick(PICKS[+e.key - 1]), e.preventDefault();
    else arrows(e);
  }

  let editor: ReturnType<typeof createEditor> | undefined;

  // typewriter scrolling keeps the line being written in the middle
  $effect(() => {
    doc.current.line;
    if (ui.focus) host?.querySelector('p.cur')?.scrollIntoView({ block: 'center' });
  });
  $effect(() => {
    if (ready) editor?.view.dom.setAttribute('spellcheck', String(prefs.spellcheck));
  });

  onMount(() => {
    let unlisten: (() => void) | undefined;
    editor = createEditor(host, {
      changed: edited,
      moved,
      picker: openPicker,
      revision: () => doc.meta.settings.revision,
      scriptLines: () => doc.lines,
    });
    setEditor(editor);
    ready = true;
    (async () => {
      const style = document.createElement('style');
      style.textContent = PAGE_CSS;
      document.head.append(style);
      await loadPrefs();
      try {
        const projects = await invoke<ProjectInfo[]>('list');
        // bring the single script of the first release into the library
        if (!projects.length) {
          const old = await invoke<string | null>('legacy');
          if (old) await invoke('create', { project: 'My Project', script: 'Untitled', data: old });
        }
        // it may have been renamed, archived or deleted since
        const last = prefs.last;
        if (last && projects.some((p) => !p.archived && p.name === last.project && p.scripts.some((s) => s.name === last.script)))
          await openScript(last.project, last.script);
        else prefs.last = null;
      } catch (e) {
        ui.problem = String(e);
      }
      unlisten = await getCurrentWindow().onCloseRequested(async (event) => {
        if (ui.screen !== 'script') return;
        if (unsaved() && !prefs.quitWithoutAsking) {
          const answer = await ask({ title: 'Quit KinoWriter?', text: 'Your latest changes are not saved yet. They will be saved before the app closes.', ok: 'Save and quit', never: true });
          if (answer === null) return event.preventDefault();
          if (answer === 'never') {
            prefs.quitWithoutAsking = true;
            await savePrefs();
          }
        }
        if (await flush()) await snapshot();
        else if (!(await confirmed({ title: 'Not saved', text: 'Your latest changes could not be saved. Close anyway?', ok: 'Close' }))) event.preventDefault();
      });
    })();
    return () => (unlisten?.(), editor?.destroy());
  });
</script>

<svelte:window
  {onkeydown}
  onpointerdown={(e) => {
    const target = e.target as HTMLElement;
    if (pop && !popEl?.contains(target)) pop = null;
    if (open && !target.closest('.m')) open = '';
  }}
/>

<div class="app" class:focus={ui.focus} style="--rev:{revision && doc.meta.settings.revision ? revision[1] : '#2f6fb5'}">
  <header class="slate">
    <div class="brand"><img src={logo} alt="KinoWriter" /></div>
    {#if ui.screen === 'script'}
      <div><small>PRODUCTION</small><b>{doc.meta.title.title || doc.name}</b></div>
      <label class="scenename">
        <small>SCENE ▾</small>
        <select value={sceneBefore?.line ?? -1} onchange={(e) => jump(+e.currentTarget.value)} aria-label="Go to scene">
          {#if !sceneBefore}<option value={-1}>—</option>{/if}
          {#each doc.layout?.scenes ?? [] as s}<option value={s.line}>{s.number}. {s.heading || '(untitled)'}</option>{/each}
        </select>
      </label>
      <div><small>PAGE</small><b>{pageNow} / {doc.layout?.pages.length ?? 1}</b></div>
      <div><small>RUNNING TIME</small><b>~{doc.layout?.pages.length ?? 1} min</b></div>
      <div><small>DRAFT</small><b class="draft">{revision && doc.meta.settings.revision ? revision[0] : 'First'}</b></div>
      <span class="grow"></span>
      <div><small>SAVED</small><b>{ui.savedAt}</b></div>
    {:else}
      <div><small>KINOWRITER</small><b>Library</b></div>
      <span class="grow"></span>
    {/if}
  </header>

  <nav class="menus" aria-label="Menu">
    {#each MENUS as menu}
      <div class="m" class:open={open === menu}>
        <button aria-haspopup="true" aria-expanded={open === menu} onclick={() => (open = open === menu ? '' : menu)} onpointerenter={() => open && (open = menu)}>{menu}</button>
        {#if open === menu}
          <div class="drop" role="menu" tabindex="-1" onkeydown={arrows}>
            {#each list.filter((a) => a.menu === menu) as a}
              <button role="menuitem" disabled={!usable(a)} onclick={() => run(a)}>
                <span>{a.checked?.() && usable(a) ? '✓ ' : ''}{a.label}</span><kbd>{showKey(keyOf(a))}</kbd>
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/each}
  </nav>

  {#if ui.problem}
    <div class="problem" role="alert">{ui.problem} <button onclick={() => (ui.problem = '')}>Dismiss</button></div>
  {/if}

  {#if ui.screen === 'library'}<Library />{/if}

  <div class="work" hidden={ui.screen !== 'script'}>
    <main class="view" hidden={ui.view !== 'script'} bind:clientWidth={viewWidth}>
      <div class="sheet" style="width:{paperWidth}in;zoom:{prefs.zoom * fit}">
        <div class="ruler" role="toolbar" aria-label="Elements">
          {#each RULER as [type, x]}
            <button style="left:{x}in" aria-pressed={doc.current.type === type} onclick={() => pick(type)}>{type === 'paren' ? 'Paren' : LABELS[type]}</button>
          {/each}
          <button style="left:7.6in" aria-haspopup="true" onclick={(e) => openPicker(e.clientX - 150, e.clientY + 12)}>More ▾</button>
        </div>
        <div class="thumbs" role="group" aria-label="Views">
          {#each [['script', 'Script'], ['title', 'Title page'], ['notes', 'Notes'], ['cards', 'Cards']] as const as [id, label]}
            <button aria-pressed={ui.view === id} onclick={() => (ui.view = id)}>{label}</button>
          {/each}
        </div>
        <article class="page" bind:this={host}></article>
      </div>
    </main>
    {#if ui.view !== 'script'}<Views />{/if}
    {#if ui.split && ui.view === 'script'}<aside class="preview" aria-label="Pages">{@html preview}</aside>{/if}
  </div>

  {#if ui.screen === 'script'}
    <footer class="timeline">
      <div class="info">
        <b>{sceneBefore ? `Scene ${sceneBefore.number}` : '—'}</b>
        <span>Page {pageNow} of {doc.layout?.pages.length ?? 1} · {countWords(doc.lines)} words · {LABELS[doc.current.type]}</span>
        {#if doc.meta.settings.pageGoal}<span>Goal: {doc.layout?.pages.length ?? 0} of {doc.meta.settings.pageGoal} pages</span>{/if}
        {#if doc.meta.settings.pagesLocked}<span>Pages locked</span>{/if}
      </div>
      {#if acts.length}<div class="acts">{#each acts as a}<span style="flex:{a.rows || 1}">{a.name}</span>{/each}</div>{/if}
      <div class="track">
        {#each doc.layout?.scenes ?? [] as s}
          <button class="clip" style="flex:{Math.max(s.rows / total, 0.01)};--c:{doc.lines[s.line]?.color ?? '#c9ccd1'}" aria-current={sceneBefore?.line === s.line} title="{s.number}. {s.heading}" onclick={() => jump(s.line)}>
            {s.number}<br />{s.heading.replace(/^(INT|EXT)[./A-Z]*\s*/, '').split(' - ')[0]}
          </button>
        {/each}
      </div>
    </footer>
  {/if}

  {#if pop}
    <div class="pop" role="menu" tabindex="-1" aria-label="Element" bind:this={popEl} onkeydown={popKey} style="left:{pop.x}px;top:{pop.y}px">
      {#each PICKS as type, i}
        <button role="menuitem" data-e={type} onclick={() => pick(type)}>{LABELS[type]}<kbd>{i + 1}</kbd></button>
      {/each}
    </div>
  {/if}

  {#if ui.dialog === 'conflict'}
    <div class="shade">
      <div class="dialog" role="alertdialog" aria-modal="true" aria-label="The file changed">
        <h2>This script changed outside KinoWriter</h2>
        <p>Keep the copy you are looking at, or load the one on disk? The other one is kept in History.</p>
        <div class="buttons">
          <button onclick={() => resolveConflict(false)}>Load the one on disk</button>
          <button class="primary" onclick={() => resolveConflict(true)}>Keep what I see</button>
        </div>
      </div>
    </div>
  {:else if ui.dialog}
    <Dialogs />
  {/if}

  {#if asking.question}
    {@const q = asking.question}
    <div class="shade">
      <form class="dialog" aria-label={q.title} onsubmit={(e) => (e.preventDefault(), q.done(q.input !== undefined ? String(new FormData(e.currentTarget).get('answer')).trim() : new FormData(e.currentTarget).has('never') ? 'never' : ''))}>
        <h2>{q.title}</h2>
        {#if q.text}<p>{q.text}</p>{/if}
        <!-- svelte-ignore a11y_autofocus -->
        {#if q.input !== undefined}<input name="answer" value={q.input} required autofocus aria-label={q.title} />{/if}
        {#if q.never}<label class="check"><input type="checkbox" name="never" /> Never show this again</label>{/if}
        <div class="buttons">
          <button type="button" onclick={() => q.done(null)}>Cancel</button>
          <!-- svelte-ignore a11y_autofocus -->
          <button class="primary" autofocus={q.input === undefined}>{q.ok ?? 'OK'}</button>
        </div>
      </form>
    </div>
  {/if}

  {#if ui.toast}<div class="toast" role="status">{ui.toast}</div>{/if}
</div>
