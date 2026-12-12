<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount } from 'svelte';
  import { ask, confirmed } from './ask.svelte';
  import { importFile } from './io';
  import { layout } from './layout';
  import { newScript, parseScript } from './script';
  import { createScript, doc, openScript, prefs, toast, ui, type ProjectInfo } from './session.svelte';
  import { TEMPLATES } from './templates';

  let projects: ProjectInfo[] = $state([]);
  let details: Record<string, string> = $state({});
  let query = $state('');
  let hits: Set<string> | null = $state(null);
  let archived = $state(false);
  let adding: { project: string; name: string; template: number } | null = $state(null);

  const templates = $derived([...TEMPLATES, ...prefs.templates]);
  const shown = $derived(
    projects
      .filter((p) => p.archived === archived)
      .map((p) => ({ ...p, scripts: p.scripts.filter((s) => !hits || hits.has(`${p.name}/${s.name}`)) }))
      .filter((p) => !hits || p.scripts.length),
  );

  async function refresh() {
    projects = await invoke<ProjectInfo[]>('list');
    for (const p of projects.filter((p) => !p.archived))
      for (const s of p.scripts) {
        try {
          const content = parseScript((await invoke<{ data: string }>('open', { project: p.name, script: s.name })).data);
          details[`${p.name}/${s.name}`] = `${layout(content).pages.length} pages · ${content.settings.status}`;
        } catch {
          details[`${p.name}/${s.name}`] = 'cannot be read';
        }
      }
  }
  onMount(refresh);

  async function attempt(work: () => Promise<unknown>) {
    try {
      await work();
      await refresh();
    } catch (e) {
      toast(String(e));
    }
  }

  async function search() {
    hits = query.trim() ? new Set((await invoke<[string, string][]>('search', { query: query.trim() })).map(([p, s]) => `${p}/${s}`)) : null;
  }

  async function newProject() {
    const name = await ask({ title: 'Name the project', input: 'My film', ok: 'Next' });
    if (name) adding = { project: name, name: 'Draft', template: 0 };
  }

  function add(e: Event) {
    e.preventDefault();
    const a = adding!;
    attempt(async () => {
      await createScript(a.project.trim(), a.name.trim(), newScript(templates[a.template]));
      adding = null;
    });
  }

  const renameProject = async (name: string) => {
    const to = await ask({ title: 'Rename project', input: name, ok: 'Rename' });
    if (to && to !== name) attempt(async () => (await invoke('rename', { project: name, script: null, to }), doc.project === name && (doc.project = to)));
  };
  const renameScript = async (project: string, name: string) => {
    const to = await ask({ title: 'Rename script', input: name, ok: 'Rename' });
    if (to && to !== name) attempt(() => invoke('rename', { project, script: name, to }));
  };
  const remove = async (project: string, script: string | null) => {
    if (await confirmed({ title: `Move "${script ?? project}" to the trash?`, text: 'You can restore it from your computer’s trash.', ok: 'Move to trash' }))
      attempt(() => invoke('remove', { project, script, archived }));
  };
</script>

<main class="library">
  <div class="bar">
    <button class="primary" onclick={newProject}>New project</button>
    <button onclick={importFile}>Import a script…</button>
    <input type="search" placeholder="Search all scripts" aria-label="Search all scripts" bind:value={query} oninput={search} />
    <label><input type="checkbox" bind:checked={archived} /> Archived</label>
  </div>

  {#if adding}
    <form class="bar" onsubmit={add}>
      <label>Project <input bind:value={adding.project} required /></label>
      <label>Script <input bind:value={adding.name} required /></label>
      <label>Template <select bind:value={adding.template}>{#each templates as t, i}<option value={i}>{t.name}</option>{/each}</select></label>
      <button class="primary">Create</button>
      <button type="button" onclick={() => (adding = null)}>Cancel</button>
    </form>
  {/if}

  {#if !shown.length}
    <p class="empty">{query ? 'Nothing matches.' : archived ? 'Nothing is archived.' : 'No scripts yet. Start a new project.'}</p>
  {/if}
  {#each shown as p (p.name)}
    <section aria-label={p.name}>
      <header>
        <h2>{p.name}</h2>
        {#if !archived}
          <button onclick={() => (adding = { project: p.name, name: `Episode ${p.scripts.length + 1}`, template: 0 })}>Add script</button>
          <button onclick={() => renameProject(p.name)}>Rename</button>
        {/if}
        <button onclick={() => attempt(() => invoke('archive', { project: p.name, archived: !p.archived }))}>{p.archived ? 'Unarchive' : 'Archive'}</button>
        <button onclick={() => remove(p.name, null)}>Delete</button>
      </header>
      <ul>
        {#each p.scripts as s (s.name)}
          <li>
            <button class="open" disabled={archived} onclick={() => (ui.problem = '', openScript(p.name, s.name))}>
              <b>{s.name}</b>
              <small>{details[`${p.name}/${s.name}`] ?? ''} · edited {new Date(s.modified).toLocaleString()}</small>
            </button>
            {#if !archived}
              <button onclick={() => renameScript(p.name, s.name)}>Rename</button>
              <button onclick={() => remove(p.name, s.name)}>Delete</button>
            {/if}
          </li>
        {/each}
      </ul>
    </section>
  {/each}
</main>
