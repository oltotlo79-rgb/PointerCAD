import { t, type MessageKey } from '../i18n/t.js';

const MATERIAL_LABEL_KEYS: Readonly<Record<string, MessageKey>> = {
  steel: 'material.steel',
  stainless: 'material.stainless',
  aluminum: 'material.aluminum',
  brass: 'material.brass',
  copper: 'material.copper',
  titanium: 'material.titanium',
  abs: 'material.abs',
  pc: 'material.pc',
  nylon: 'material.nylon',
  acrylic: 'material.acrylic',
  pla: 'material.pla',
  glass: 'material.glass',
  rubber: 'material.rubber',
  'wood-hinoki': 'material.wood-hinoki',
  'wood-sugi': 'material.wood-sugi',
  'wood-oak': 'material.wood-oak',
  'wood-walnut': 'material.wood-walnut',
  'wood-teak': 'material.wood-teak',
  'wood-maple': 'material.wood-maple',
};

export function materialLabel(materialId: string, fallback: string): string {
  const key = MATERIAL_LABEL_KEYS[materialId];
  return key === undefined ? fallback : t(key);
}
