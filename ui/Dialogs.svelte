<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount } from 'svelte';
  import { actions, keyOf, pressed, showKey } from './actions';
  import { ask, confirmed } from './ask.svelte';
  import { exportScript, FORMATS, type Format } from './io';
  import { ELEMENTS, LABELS, type Line, type Template } from './model';
  import { parseScript } from './script';
  import { DISCORD_PRESETS, doc, fillVariables, getEditor, jump, metaChanged, prefs, savePrefs, script, setLines, snapshot, tellDiscord, toast, ui } from './session.svelte';
  import { TEMPLATES } from './templates';
  import { characters, compare, findAll, locations, renameCharacter, renameLocation, replaceAll, report, sceneRanges } from './tools';

  const d = ui.dialog;
  const close = () => ((ui.dialog = ''), ui.screen === 'script' && getEditor().view.focus());
  const lines = () => getEditor().lines();

  // find and replace
  let query = $state('');
  let replacement = $state('');
  let matchCase = $state(false);
  let wholeWord = $state(false);
  let at = $state(-1);
  const matches = $derived(findAll(doc.lines, query, matchCase, wholeWord));
  function step(by: number) {
    if (!matches.length) return;
    at = (at + by + matches.length) % matches.length;
    const m = matches[at];
    jump(m.line, m.from, m.to);
  }
  function replaceOne() {
    const m = matches[at];
    if (!m) return step(1);
    setLines(replaceAll(lines(), [m], replacement));
  }
  async function replaceEvery() {
    await snapshot();
    const n = matches.length;
    setLines(replaceAll(lines(), matches, replacement));
    toast(`Replaced ${n}`);
  }

  // rename
  let what: 'character' | 'location' = $state('character');
  let from = $state('');
  let to = $state('');
  const names = $derived(what === 'character' ? characters(doc.lines) : locations(doc.lines));
  async function rename(e: Event) {
    e.preventDefault();
    await snapshot();
    setLines(what === 'character' ? renameCharacter(lines(), from, to) : renameLocation(lines(), from, to));
    toast(`${from} is now ${to.toUpperCase()}`);
    close();
  }

  // go to
  let target = $state('');
  function go(e: Event, kind: 'page' | 'scene') {
    e.preventDefault();
    const scenes = doc.layout?.scenes ?? [];
    const line = kind === 'scene'
      ? scenes.find((s) => s.number.toLowerCase() === target.trim().toLowerCase())?.line
      : target.trim() === doc.layout?.pages[0].label ? 0 : doc.layout?.breaks.find((b) => b.label.toLowerCase() === target.trim().toLowerCase())?.line;
    if (line === undefined) return toast(`There is no ${kind} ${target}`);
    close();
    jump(line);
  }

  // export
  let format: Format = $state('pdf');
  let titlePage = $state(true);
  let anonymous = $state(false);
  let watermark = $state('');
  let highlight = $state('');
  let chosen: number[] = $state([]);
  function doExport(e: Event) {
    e.preventDefault();
    close();
    exportScript(format, { title: titlePage, anonymous, watermark: watermark.trim() || undefined, highlight: highlight || undefined, onlyScenes: chosen.length ? [...chosen].sort((a, b) => a - b) : undefined }).catch((err) => toast(`Export failed: ${err}`));
  }

  // history
  interface Snap { id: string; label: string; time: number }
  let snaps: Snap[] = $state([]);
  let old: Line[] | null = $state(null);
  let restoring: number[] = $state([]);
  const changes = $derived(old ? compare(old, doc.lines).filter((c) => c.kind !== 'same') : []);
  const oldScenes = $derived(old ? sceneRanges(old).map(([a, b]) => old!.slice(a, b)) : []);
  const readSnap = async (id: string) => parseScript(await invoke<string>('read_snapshot', { project: doc.project, script: doc.name, id }));
  async function choose(id: string) {
    restoring = [];
    old = (await readSnap(id).catch((e) => (toast(String(e)), null)))?.lines ?? null;
  }
  async function restoreAll() {
    if (!old || !(await confirmed({ title: 'Restore this whole draft?', text: 'The current script is kept in history first.', ok: 'Restore' }))) return;
    await snapshot('Before restore');
    setLines(old);
    close();
  }
  async function restoreScenes() {
    await snapshot('Before restore');
    let now = lines();
    for (const i of restoring) {
      const scene = oldScenes[i];
      const match = sceneRanges(now).find(([a]) => now[a].text === scene[0].text);
      if (match) now.splice(match[0], match[1] - match[0], ...scene);
      else now = [...now, ...scene];
    }
    setLines(now);
    close();
  }

  // template editor
  let template: Template = $state(structuredClone($state.snapshot(doc.meta.template)) as Template);
  const all = $derived([...TEMPLATES, ...prefs.templates]);
  const useAs = (t: Template) => (template = structuredClone($state.snapshot(t)) as Template);
  async function applyTemplate(e: Event, save: boolean) {
    e.preventDefault();
    for (const s of Object.values(template.elements)) if (!(s.width >= 0.5 && s.left >= 0 && s.left + s.width <= 8.5)) return toast('Every element must fit on the page');
    if (save) {
      if (TEMPLATES.some((t) => t.name === template.name)) template.name = `${template.name} (mine)`;
      prefs.templates = [...prefs.templates.filter((t) => t.name !== template.name), $state.snapshot(template) as Template];
      savePrefs();
    }
    await snapshot();
    doc.meta.template = $state.snapshot(template) as Template;
    metaChanged();
    close();
  }
  async function exportTemplate() {
    await invoke('export', { name: template.name.replace(/[<>:"/\\|?*]/g, ''), extension: 'json', bytes: Array.from(new TextEncoder().encode(JSON.stringify(template, null, 2))) });
  }
  async function importTemplate() {
    try {
      const file = await invoke<{ data: string } | null>('import');
      if (!file) return;
      const t = JSON.parse(file.data) as Template;
      if (!t.name || !ELEMENTS.every((e) => typeof t.elements?.[e]?.width === 'number')) throw new Error('not a template file');
      useAs(t);
    } catch (e) {
      toast(`Could not read the template: ${e}`);
    }
  }

  const stats = d === 'reports' ? report(script()) : null;
  const today = new Date().toLocaleDateString('sv');

  // shortcuts
  function capture(e: KeyboardEvent, id: string) {
    if (['Tab', 'Escape', 'Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Backspace') prefs.shortcuts[id] = '';
    else if (e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) prefs.shortcuts[id] = pressed(e);
    else return;
    savePrefs();
  }

  let backup: string | null = $state(null);
  async function setBackup(off: boolean) {
    backup = await invoke<string | null>('backup_choose', { off }).catch((e) => (toast(String(e)), backup));
  }

  const discordChanged = () => (savePrefs(), tellDiscord());
  function preset() {
    const lines = DISCORD_PRESETS[prefs.discord.preset];
    if (lines) [prefs.discord.line1, prefs.discord.line2] = lines;
    discordChanged();
  }

  let element: HTMLElement;
  onMount(() => {
    if (d === 'history') invoke<Snap[]>('snapshots', { project: doc.project, script: doc.name }).then((s) => (snaps = s));
    if (d === 'backup') invoke<string | null>('backup_get').then((b) => (backup = b));
    element.querySelector<HTMLElement>('input, select, button')?.focus();
  });
</script>

<div class="shade" class:light={d === 'find'}>
  <div class="dialog" class:wide={d === 'template' || d === 'reports' || d === 'history'} class:corner={d === 'find'} role="dialog" aria-modal={d !== 'find'} aria-label={d} bind:this={element}>
    <button class="x" aria-label="Close" onclick={close}>✕</button>

    {#if d === 'find'}
      <h2>Find and replace</h2>
      <form onsubmit={(e) => (e.preventDefault(), step(1))}>
        <label>Find <input bind:value={query} oninput={() => (at = -1)} /></label>
        <label>Replace with <input bind:value={replacement} /></label>
        <label class="check"><input type="checkbox" bind:checked={matchCase} /> Match case</label>
        <label class="check"><input type="checkbox" bind:checked={wholeWord} /> Whole word</label>
        <p role="status">{matches.length} found{at >= 0 ? `, showing ${at + 1}` : ''}</p>
        <div class="buttons">
          <button type="button" onclick={() => step(-1)}>Previous</button>
          <button class="primary">Next</button>
          <button type="button" onclick={replaceOne}>Replace</button>
          <button type="button" disabled={!matches.length} onclick={replaceEvery}>Replace all</button>
        </div>
      </form>
    {:else if d === 'rename'}
      <h2>Rename everywhere</h2>
      <form onsubmit={rename}>
        <label>What <select bind:value={what} onchange={() => (from = '')}><option value="character">Character</option><option value="location">Location</option></select></label>
        <label>From <select bind:value={from} required>{#each names as n}<option>{n}</option>{/each}</select></label>
        <label>To <input bind:value={to} required /></label>
        <div class="buttons"><button class="primary" disabled={!from || !to.trim()}>Rename</button></div>
      </form>
    {:else if d === 'goto'}
      <h2>Go to</h2>
      <form onsubmit={(e) => go(e, 'scene')}>
        <label>Number <input bind:value={target} required /></label>
        <div class="buttons">
          <button type="button" onclick={(e) => go(e, 'page')}>Go to page</button>
          <button class="primary">Go to scene</button>
        </div>
      </form>
    {:else if d === 'export'}
      <h2>Export</h2>
      <form onsubmit={doExport}>
        <label>Format <select bind:value={format}>{#each Object.entries(FORMATS) as [k, v]}<option value={k}>{v}</option>{/each}</select></label>
        {#if format !== 'kwr'}
          <label class="check"><input type="checkbox" bind:checked={anonymous} /> Leave out my name and contact (for contests)</label>
        {/if}
        {#if ['pdf', 'html', 'txt'].includes(format)}
          <label class="check"><input type="checkbox" bind:checked={titlePage} /> Include the title page</label>
          <fieldset>
            <legend>Only these scenes (sides). None ticked means all.</legend>
            {#each doc.layout?.scenes ?? [] as s, i}
              <label class="check"><input type="checkbox" value={i} bind:group={chosen} /> {s.number}. {s.heading}</label>
            {/each}
          </fieldset>
        {/if}
        {#if format === 'pdf' || format === 'html'}
          <label>Watermark <input bind:value={watermark} placeholder="Recipient’s name" /></label>
          <label>Highlight a character <select bind:value={highlight}><option value="">None</option>{#each characters(doc.lines) as c}<option>{c}</option>{/each}</select></label>
        {/if}
        <div class="buttons"><button class="primary">Export…</button></div>
      </form>
    {:else if d === 'history'}
      <h2>History</h2>
      <div class="split">
        <ul>
          {#each snaps as s}
            <li><button onclick={() => choose(s.id)}>{s.label || 'Autosaved'}<small>{new Date(s.time).toLocaleString()}</small></button></li>
          {:else}<li>Nothing yet.</li>{/each}
        </ul>
        <div>
          {#if old}
            <p>{changes.length ? `${changes.length} lines differ. + is in your script now, − was in this draft.` : 'No differences from the current script.'}</p>
            <ul class="diff">{#each changes as c}<li class={c.kind}>{c.kind === 'added' ? '+' : '−'} {c.line.text}</li>{/each}</ul>
            {#if oldScenes.length}
              <fieldset><legend>Restore single scenes</legend>
                {#each oldScenes as s, i}<label class="check"><input type="checkbox" value={i} bind:group={restoring} /> {s[0].text}</label>{/each}
              </fieldset>
            {/if}
            <div class="buttons">
              <button disabled={!restoring.length} onclick={restoreScenes}>Restore ticked scenes</button>
              <button onclick={restoreAll}>Restore whole draft</button>
            </div>
          {:else}<p>Pick a draft to compare it with the script.</p>{/if}
        </div>
      </div>
    {:else if d === 'template'}
      <h2>Template</h2>
      <form onsubmit={(e) => applyTemplate(e, false)}>
        <label>Start from <select onchange={(e) => useAs(all[+e.currentTarget.value])} value=""><option value="" disabled>Choose…</option>{#each all as t, i}<option value={i}>{t.name}</option>{/each}</select></label>
        <label>Name <input bind:value={template.name} required /></label>
        <label>Paper <select bind:value={template.paper}><option value="letter">US Letter</option><option value="a4">A4</option></select></label>
        <label>Top margin (in) <input type="number" step="0.1" min="0.5" max="2" bind:value={template.top} /></label>
        <label>Bottom margin (in) <input type="number" step="0.1" min="0.5" max="2" bind:value={template.bottom} /></label>
        <label>Header <input bind:value={template.header} placeholder={'{title} {draft} {author} {page}'} /></label>
        <label>Footer <input bind:value={template.footer} /></label>
        <label class="check"><input type="checkbox" bind:checked={template.contd} /> (CONT'D) when a character resumes</label>
        <label class="check"><input type="checkbox" bind:checked={template.actNewPage} /> Each act starts a page</label>
        <label class="check"><input type="checkbox" bind:checked={template.sceneNewPage} /> Each scene starts a page</label>
        <label class="check"><input type="checkbox" bind:checked={template.letterScenes} /> Letter the scenes</label>
        <label class="check"><input type="checkbox" bind:checked={template.castList} /> Cast list under scene headings</label>
        <div class="scroll">
          <table>
            <thead><tr><th>Element</th><th>Left</th><th>Width</th><th>Space</th><th>Caps</th><th>Bold</th><th>Italic</th><th>Under</th><th>Align</th><th>Enter gives</th><th>Tab gives</th></tr></thead>
            <tbody>
              {#each ELEMENTS.filter((e) => e !== 'pagebreak') as e}
                <tr>
                  <th>{LABELS[e]}</th>
                  <td><input type="number" step="0.1" min="0" max="8" aria-label="{e} left" bind:value={template.elements[e].left} /></td>
                  <td><input type="number" step="0.1" min="0.5" max="7" aria-label="{e} width" bind:value={template.elements[e].width} /></td>
                  <td><input type="number" min="0" max="4" aria-label="{e} space above" bind:value={template.elements[e].before} /></td>
                  <td><input type="checkbox" aria-label="{e} capitals" bind:checked={template.elements[e].caps} /></td>
                  <td><input type="checkbox" aria-label="{e} bold" bind:checked={template.elements[e].bold} /></td>
                  <td><input type="checkbox" aria-label="{e} italic" bind:checked={template.elements[e].italic} /></td>
                  <td><input type="checkbox" aria-label="{e} underline" bind:checked={template.elements[e].underline} /></td>
                  <td><select aria-label="{e} alignment" bind:value={template.elements[e].align}><option value={undefined}>Left</option><option value="center">Centre</option><option value="right">Right</option></select></td>
                  <td><select aria-label="{e} enter" bind:value={template.elements[e].enter}>{#each ELEMENTS as o}<option value={o}>{LABELS[o]}</option>{/each}</select></td>
                  <td><select aria-label="{e} tab" bind:value={template.elements[e].tab}>{#each ELEMENTS as o}<option value={o}>{LABELS[o]}</option>{/each}</select></td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
        <div class="buttons">
          <button type="button" onclick={importTemplate}>Import file…</button>
          <button type="button" onclick={exportTemplate}>Share as file…</button>
          <button type="button" onclick={(e) => applyTemplate(e, true)}>Save as my template and use</button>
          <button class="primary">Use for this script</button>
        </div>
      </form>
    {:else if d === 'production'}
      <h2>Scene numbers and locks</h2>
      <label>Show numbers <select bind:value={doc.meta.settings.sceneNumbers} onchange={metaChanged}><option value="none">No</option><option value="left">Left</option><option value="right">Right</option><option value="both">Both sides</option></select></label>
      <label>Inserted scenes <select bind:value={doc.meta.settings.numberStyle} onchange={metaChanged}><option value="suffix">4A (after 4)</option><option value="prefix">A5 (before 5)</option></select></label>
      <label>Status <select bind:value={doc.meta.settings.status} onchange={metaChanged}><option value="outline">Outline</option><option value="draft">Draft</option><option value="revision">Revision</option><option value="locked">Locked</option></select></label>
      <p>Scenes: {doc.meta.settings.scenesLocked ? 'locked' : 'not locked'}. Pages: {doc.meta.settings.pagesLocked ? 'locked' : 'not locked'}. Use the Production menu to change these.</p>
    {:else if d === 'reports' && stats}
      <h2>Reports and goals</h2>
      <p>{stats.pages} pages · about {stats.minutes} minutes · {stats.words} words · {stats.dialogue}% dialogue · {prefs.days[today] ?? 0} words today{doc.meta.settings.dailyGoal ? ` of ${doc.meta.settings.dailyGoal}` : ''}</p>
      <label>Page goal <input type="number" min="0" bind:value={doc.meta.settings.pageGoal} onchange={metaChanged} /></label>
      <label>Words a day <input type="number" min="0" bind:value={doc.meta.settings.dailyGoal} onchange={metaChanged} /></label>
      <div class="scroll">
        <h3>Scenes</h3>
        <table><thead><tr><th>No.</th><th>Heading</th><th>Page</th><th>Length</th><th>Characters</th></tr></thead>
          <tbody>{#each stats.scenes as s}<tr><td>{s.number}</td><td>{s.heading}</td><td>{s.page}</td><td>{s.length}</td><td>{[...new Set(s.characters)].join(', ')}</td></tr>{/each}</tbody></table>
        <h3>Characters</h3>
        <table><thead><tr><th>Name</th><th>Speeches</th><th>Words</th><th>Scenes</th></tr></thead>
          <tbody>{#each stats.characters as c}<tr><td>{c.name}</td><td>{c.lines}</td><td>{c.words}</td><td>{c.scenes}</td></tr>{/each}</tbody></table>
        <h3>Locations</h3>
        <table><thead><tr><th>Location</th><th>Scenes</th></tr></thead><tbody>{#each stats.locations as l}<tr><td>{l.name}</td><td>{l.scenes}</td></tr>{/each}</tbody></table>
      </div>
    {:else if d === 'discord'}
      <h2>Discord presence</h2>
      <p>Shows KinoWriter on your Discord profile while you write. Off unless you turn it on. Only the text below can be changed.</p>
      <label class="check"><input type="checkbox" bind:checked={prefs.discord.enabled} onchange={discordChanged} /> Show on Discord</label>
      {#if ui.screen === 'script'}
        <label class="check"><input type="checkbox" bind:checked={doc.meta.settings.hideFromDiscord} onchange={() => (metaChanged(), tellDiscord())} /> Never show this script</label>
      {/if}
      <label>Preset <select bind:value={prefs.discord.preset} onchange={preset}><option value="private">Private</option><option value="scene">Show scene</option><option value="progress">Show progress</option><option value="custom">Custom</option></select></label>
      <label>Line 1 <input maxlength="128" bind:value={prefs.discord.line1} oninput={() => (prefs.discord.preset = 'custom')} onchange={discordChanged} /></label>
      <label>Line 2 <input maxlength="128" bind:value={prefs.discord.line2} oninput={() => (prefs.discord.preset = 'custom')} onchange={discordChanged} /></label>
      <small>Words you can use: {'{title} {project} {scene} {sceneNo} {page} {pages} {words} {element} {draft} {template}'}</small>
      <div class="card" aria-label="Preview"><b>KinoWriter</b><div>{fillVariables(prefs.discord.line1)}</div><div>{fillVariables(prefs.discord.line2)}</div></div>
    {:else if d === 'shortcuts'}
      <h2>Keyboard shortcuts</h2>
      <p>Select a box and press the keys. Backspace removes a shortcut.</p>
      <div class="scroll">
        {#each actions().filter((a) => !['undo', 'redo'].includes(a.id)) as a}
          <label>{a.label}<input readonly value={showKey(keyOf(a))} onkeydown={(e) => capture(e, a.id)} /></label>
        {/each}
      </div>
      <div class="buttons"><button onclick={() => ((prefs.shortcuts = {}), savePrefs())}>Reset all</button></div>
    {:else if d === 'backup'}
      <h2>Backup folder</h2>
      <p>Every save also writes a copy here, for a USB drive or a synced folder.</p>
      <p><b>{backup ?? 'Off'}</b></p>
      <div class="buttons">
        <button disabled={!backup} onclick={() => setBackup(true)}>Turn off</button>
        <button class="primary" onclick={() => setBackup(false)}>Choose folder…</button>
      </div>
    {:else if d === 'guide'}
      <h2>How to write with KinoWriter</h2>
      <table><thead><tr><th>You are on</th><th>Enter gives</th><th>Tab gives</th></tr></thead>
        <tbody>{#each ELEMENTS.slice(0, 6) as e}<tr><th>{LABELS[e]}</th><td>{LABELS[doc.meta.template.elements[e].enter]}</td><td>{LABELS[doc.meta.template.elements[e].tab]}</td></tr>{/each}</tbody></table>
      <ul>
        <li>Type INT. or EXT. and the line becomes a scene heading.</li>
        <li>Enter on an empty line opens the list of elements.</li>
        <li>Suggestions appear for names, places and times. Tab or Enter accepts; Esc closes.</li>
        <li>Press Esc, then Tab, to move from the page to the rest of the window.</li>
      </ul>
    {:else if d === 'about'}
      <h2>KinoWriter 1.0.1</h2>
      <p>A free, open-source screenwriting app. MIT licence.</p>
      <p>Your scripts stay on this computer. KinoWriter makes no network connections; Discord presence, if you turn it on, goes through the Discord app on this computer.</p>
      <p>Courier Prime font: SIL Open Font License.</p>
    {/if}
  </div>
</div>
