<script lang="ts">
  import type { Line, TitlePage } from './model';
  import { doc, jump, markDirty, refresh, setLines, ui } from './session.svelte';
  import { moveScene, sceneRanges } from './tools';

  const FIELDS: [keyof TitlePage, string][] = [
    ['title', 'Title'], ['credit', 'Credit'], ['author', 'Author'], ['source', 'Based on'], ['draft', 'Draft and date'], ['contact', 'Contact'], ['copyright', 'Copyright'],
  ];
  const COLORS = ['#c9ccd1', '#f2c94c', '#f28b82', '#81c995', '#8ab4f8', '#c58af9', '#fcad70'];

  let mode: 'cards' | 'outline' = $state('cards');
  let dragged = -1;

  const cards = $derived(
    sceneRanges(doc.lines).map(([start, end], n) => {
      const body = doc.lines.slice(start, end);
      const synopsis = body.findIndex((l) => l.type === 'synopsis');
      return { n, start, heading: doc.lines[start], synopsis: synopsis < 0 ? '' : body[synopsis].text, at: synopsis < 0 ? -1 : start + synopsis, info: doc.layout?.scenes.find((s) => s.line === start) };
    }),
  );
  const outline = $derived(doc.lines.map((line, i) => ({ line, i })).filter(({ line }) => ['section', 'scene', 'synopsis', 'newact'].includes(line.type)));

  function write(change: (lines: Line[]) => void) {
    const lines = [...doc.lines];
    change(lines);
    setLines(lines);
  }
  function synopsis(card: { start: number; at: number }, text: string) {
    write((lines) => {
      if (card.at >= 0) lines[card.at] = { type: 'synopsis', text };
      else if (text) lines.splice(card.start + 1, 0, { type: 'synopsis', text });
    });
  }
  const recolor = (start: number, color: string) => write((lines) => (lines[start] = { ...lines[start], color }));
  const move = (from: number, to: number) => setLines(moveScene(doc.lines, from, to));

  function titled() {
    markDirty();
    refresh();
  }
</script>

{#if ui.view === 'title'}
  <section class="pane form" aria-label="Title page">
    <h2>Title page</h2>
    {#each FIELDS as [key, label]}
      <label>{label}
        {#if key === 'contact' || key === 'copyright' || key === 'source'}
          <textarea rows="3" bind:value={doc.meta.title[key]} oninput={titled}></textarea>
        {:else}
          <input bind:value={doc.meta.title[key]} oninput={titled} />
        {/if}
      </label>
    {/each}
  </section>
{:else if ui.view === 'notes'}
  <section class="pane form" aria-label="Notes">
    <h2>Notes</h2>
    <textarea class="notes" bind:value={doc.meta.notes} oninput={markDirty} aria-label="Script notes" placeholder="Anything that should travel with this script but never print."></textarea>
  </section>
{:else}
  <section class="pane" aria-label="Cards and outline">
    <div class="bar">
      <button aria-pressed={mode === 'cards'} onclick={() => (mode = 'cards')}>Cards</button>
      <button aria-pressed={mode === 'outline'} onclick={() => (mode = 'outline')}>Outline</button>
    </div>
    {#if !cards.length}<p class="empty">Scene headings in the script appear here as cards.</p>{/if}
    {#if mode === 'cards'}
      <ol class="cards">
        {#each cards as c (c.n)}
          <li draggable="true" style="--c:{c.heading.color ?? COLORS[0]}" ondragstart={() => (dragged = c.n)} ondragover={(e) => e.preventDefault()} ondrop={(e) => (e.preventDefault(), move(dragged, c.n))}>
            <header>
              <button onclick={() => jump(c.start)}>{c.info?.number ?? c.n + 1}. {c.heading.text || '(untitled)'}</button>
            </header>
            <textarea rows="4" value={c.synopsis} placeholder="What happens here?" aria-label="Synopsis of scene {c.n + 1}" onchange={(e) => synopsis(c, e.currentTarget.value.replace(/\n/g, ' '))}></textarea>
            <small>page {c.info?.page} · {c.heading.omitted ? 'omitted' : (c.info?.characters.length ? [...new Set(c.info.characters)].join(', ') : 'no dialogue')}</small>
            <footer>
              <button aria-label="Move earlier" disabled={c.n === 0} onclick={() => move(c.n, c.n - 1)}>←</button>
              <button aria-label="Move later" disabled={c.n === cards.length - 1} onclick={() => move(c.n, c.n + 1)}>→</button>
              <span class="grow"></span>
              {#each COLORS as color, i}
                <button class="swatch" style="background:{color}" aria-label="Colour {i + 1}" aria-pressed={c.heading.color === color} onclick={() => recolor(c.start, color)}></button>
              {/each}
            </footer>
          </li>
        {/each}
      </ol>
    {:else}
      <ul class="outline">
        {#each outline as { line, i }}
          <li class={line.type}><button onclick={() => jump(i)}>{line.text || '(empty)'}</button></li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}
