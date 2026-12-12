// The document as saved to disk. Order of ELEMENTS = Ctrl+1..9, then the rest.
export const ELEMENTS = [
  'scene', 'action', 'character', 'paren', 'dialogue', 'transition', 'shot', 'centered', 'note',
  'lyrics', 'newact', 'endact', 'section', 'synopsis', 'pagebreak',
] as const;
export type Element = (typeof ELEMENTS)[number];

export const LABELS: Record<Element, string> = {
  scene: 'Scene', action: 'Action', character: 'Character', paren: 'Parenthetical', dialogue: 'Dialogue',
  transition: 'Transition', shot: 'Shot', centered: 'Centered', note: 'Note', lyrics: 'Lyrics',
  newact: 'New act', endact: 'End of act', section: 'Section', synopsis: 'Synopsis', pagebreak: 'Page break',
};

/** never printed or counted in pages */
export const HIDDEN: Element[] = ['note', 'section', 'synopsis'];

export type MarkKind = 'b' | 'i' | 'u';
export interface Line {
  type: Element;
  text: string;
  marks?: [number, number, MarkKind][];
  /** scene number fixed by locking */
  num?: string;
  /** revision set that last changed this line, 0 = first draft */
  rev?: number;
  omitted?: boolean;
  /** on a character line: speech runs beside the previous one */
  dual?: boolean;
  color?: string;
  /** a locked page starts at this offset of this line */
  lock?: { page: string; at: number };
}

export interface TitlePage {
  title: string; credit: string; author: string; source: string; draft: string; contact: string; copyright: string;
}

export interface ElementStyle {
  /** inches from the paper's left edge */
  left: number;
  width: number;
  /** blank lines above */
  before: number;
  align?: 'center' | 'right';
  caps?: boolean;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  spacing?: number;
  enter: Element;
  tab: Element;
}

export interface Template {
  name: string;
  paper: 'letter' | 'a4';
  /** inches */
  top: number;
  bottom: number;
  elements: Record<Element, ElementStyle>;
  header: string;
  footer: string;
  /** NAME (CONT'D) when the same character resumes after action */
  contd: boolean;
  actNewPage: boolean;
  sceneNewPage: boolean;
  /** multi-camera: scenes are lettered and list their cast */
  letterScenes: boolean;
  castList: boolean;
}

export interface Settings {
  sceneNumbers: 'none' | 'left' | 'right' | 'both';
  scenesLocked: boolean;
  numberStyle: 'suffix' | 'prefix';
  pagesLocked: boolean;
  /** 0 = not revising */
  revision: number;
  revisions: { set: number; date: string }[];
  status: 'outline' | 'draft' | 'revision' | 'locked';
  pageGoal: number;
  dailyGoal: number;
  hideFromDiscord: boolean;
}

export interface Script {
  version: 2;
  lines: Line[];
  title: TitlePage;
  notes: string;
  template: Template;
  settings: Settings;
}

// common production order; the first draft is white
export const REVISION_COLORS = [
  ['White', '#888888'], ['Blue', '#2f6fb5'], ['Pink', '#b83a60'], ['Yellow', '#846800'], ['Green', '#247047'],
  ['Goldenrod', '#9a6a00'], ['Buff', '#8a6d46'], ['Salmon', '#b4533f'], ['Cherry', '#a3143c'],
  ['Second Blue', '#2f6fb5'], ['Second Pink', '#b83a60'], ['Second Yellow', '#846800'],
] as const;

export const emptyTitle = (): TitlePage => ({
  title: '', credit: 'Written by', author: '', source: '', draft: '', contact: '', copyright: '',
});

export const defaultSettings = (): Settings => ({
  sceneNumbers: 'none', scenesLocked: false, numberStyle: 'suffix', pagesLocked: false, revision: 0,
  revisions: [], status: 'draft', pageGoal: 0, dailyGoal: 0, hideFromDiscord: false,
});
