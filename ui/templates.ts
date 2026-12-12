import type { Element, ElementStyle, Template } from './model';

const s = (left: number, width: number, before: number, enter: Element, tab: Element, more: Partial<ElementStyle> = {}): ElementStyle => ({
  left, width, before, enter, tab, ...more,
});

// spec §7 and §8: US feature metrics and the Enter/Tab table
const usElements = (): Template['elements'] => ({
  scene: s(1.5, 6, 1, 'action', 'action', { caps: true }),
  action: s(1.5, 6, 1, 'action', 'character'),
  character: s(3.7, 3.3, 1, 'dialogue', 'paren', { caps: true }),
  paren: s(3.1, 2, 0, 'dialogue', 'dialogue'),
  dialogue: s(2.5, 3.5, 0, 'action', 'paren'),
  transition: s(5.5, 2, 1, 'scene', 'character', { caps: true, align: 'right' }),
  shot: s(1.5, 6, 1, 'action', 'action', { caps: true }),
  centered: s(1.5, 6, 1, 'action', 'action', { align: 'center' }),
  note: s(1.5, 6, 1, 'action', 'action', { italic: true }),
  lyrics: s(2.5, 3.5, 0, 'lyrics', 'dialogue', { italic: true }),
  newact: s(1.5, 6, 1, 'scene', 'action', { caps: true, underline: true, align: 'center' }),
  endact: s(1.5, 6, 2, 'newact', 'action', { caps: true, underline: true, align: 'center' }),
  section: s(1.5, 6, 1, 'synopsis', 'scene', { bold: true }),
  synopsis: s(1.5, 6, 0, 'scene', 'action', { italic: true }),
  pagebreak: s(1.5, 6, 0, 'scene', 'action'),
});

function make(name: string, change: Partial<Template> = {}, elements: Partial<Template['elements']> = {}): Template {
  return {
    name, paper: 'letter', top: 1, bottom: 1, header: '', footer: '', contd: true,
    actNewPage: false, sceneNewPage: false, letterScenes: false, castList: false,
    ...change,
    elements: { ...usElements(), ...elements },
  };
}

const us = usElements();

export const TEMPLATES: Template[] = [
  make('US feature'),
  make('Feature (A4)', { paper: 'a4' }, {
    scene: { ...us.scene, width: 5.75 }, action: { ...us.action, width: 5.75 }, shot: { ...us.shot, width: 5.75 },
    centered: { ...us.centered, width: 5.75 }, character: { ...us.character, width: 3 },
    transition: { ...us.transition, left: 5.25 }, newact: { ...us.newact, width: 5.75 },
    endact: { ...us.endact, width: 5.75 }, note: { ...us.note, width: 5.75 },
  }),
  make('TV one-hour', { actNewPage: true }),
  make('TV half-hour (single camera)', { actNewPage: true }),
  make('TV multi-camera', { actNewPage: true, sceneNewPage: true, letterScenes: true, castList: true }, {
    action: { ...us.action, caps: true },
    scene: { ...us.scene, underline: true },
    dialogue: { ...us.dialogue, spacing: 2 },
  }),
  make('Stage play (beta)', { actNewPage: true, contd: false }, {
    scene: { ...us.scene, before: 2 },
    action: { ...us.action, left: 4, width: 3.5 },
    character: { ...us.character, left: 4.25, width: 3 },
    paren: { ...us.paren, left: 3, width: 3 },
    dialogue: { ...us.dialogue, left: 1.5, width: 6 },
    lyrics: { ...us.lyrics, left: 2, width: 5 },
  }),
  make('Audio drama (beta)', { contd: false }, {
    action: { ...us.action, caps: true, underline: true },
    character: { ...us.character, left: 1.5, width: 2.5 },
    paren: { ...us.paren, left: 2.5, width: 4 },
    dialogue: { ...us.dialogue, left: 2.5, width: 5 },
  }),
];
