import type { SceneImpl } from './types';
import { s01, s02, s03 } from './act1';
import { s04 } from './act2';
import { p06, p07, p08, p09 } from './calc';
import { p11, p12, p13 } from './integral';
import { pe7 } from './engine';
import { s12 } from './act3';
import { s13, s14, s15, s16 } from './act4';

export const SCENE_IMPLS: Record<string, SceneImpl> = { s01, s02, s03, s04, p06, pe7, p07, p08, p09, p11, p12, p13, s12, s13, s14, s15, s16 };
