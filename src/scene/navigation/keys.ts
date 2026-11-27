/**
 * Touches du clavier → actions de déplacement, pour les claviers AZERTY et QWERTY.
 *
 * On lit d'abord `KeyboardEvent.code`, la **position** de la touche (celle d'un clavier
 * QWERTY américain, quelle que soit la disposition) : `KeyW` est la touche « Z » d'un
 * clavier AZERTY et « W » d'un QWERTY. ZQSD (AZERTY) et WASD (QWERTY) tombent donc sur les
 * mêmes codes, sans rien régler. Si le code est absent ou inconnu (certains navigateurs,
 * bureaux à distance), on se rabat sur `KeyboardEvent.key`, le caractère tapé.
 *
 * Module pur : ni DOM ni WebGL.
 */

/** Une action de déplacement. */
export type MoveAction =
  | 'avancer'
  | 'reculer'
  | 'gauche'
  | 'droite'
  | 'tourner-gauche'
  | 'tourner-droite'
  | 'plus-vite';

/** Par position de touche (`code`). */
const BY_CODE: Readonly<Record<string, MoveAction>> = {
  ArrowUp: 'avancer',
  ArrowDown: 'reculer',
  ArrowLeft: 'tourner-gauche',
  ArrowRight: 'tourner-droite',
  KeyW: 'avancer', // Z en AZERTY, W en QWERTY
  KeyS: 'reculer',
  KeyA: 'gauche', // Q en AZERTY, A en QWERTY
  KeyD: 'droite',
  ShiftLeft: 'plus-vite',
  ShiftRight: 'plus-vite',
};

/** Par caractère (`key`), en minuscules : repli quand le code est inconnu. */
const BY_KEY: Readonly<Record<string, MoveAction>> = {
  arrowup: 'avancer',
  arrowdown: 'reculer',
  arrowleft: 'tourner-gauche',
  arrowright: 'tourner-droite',
  z: 'avancer',
  w: 'avancer',
  s: 'reculer',
  q: 'gauche',
  a: 'gauche',
  d: 'droite',
  shift: 'plus-vite',
};

/** Action d'une touche, ou `null` si elle ne sert pas au déplacement. */
export function moveActionOf(code: string | undefined, key: string | undefined): MoveAction | null {
  if (code && Object.hasOwn(BY_CODE, code)) return BY_CODE[code]!;
  if (key) {
    const k = key.toLowerCase();
    if (Object.hasOwn(BY_KEY, k)) return BY_KEY[k]!;
  }
  return null;
}

/** Ce que les touches enfoncées demandent, chaque axe entre −1 et 1. */
export interface MoveInput {
  /** 1 : avancer ; −1 : reculer. */
  readonly forward: number;
  /** 1 : pas de côté à droite ; −1 : à gauche. */
  readonly strafe: number;
  /** 1 : tourner à droite (sens horaire vu d'en haut) ; −1 : à gauche. */
  readonly turn: number;
  /** Maj enfoncée ou option « Plus vite ». */
  readonly fast: boolean;
}

export const NO_MOVE: MoveInput = { forward: 0, strafe: 0, turn: 0, fast: false };

/** Combine les actions en cours (deux touches opposées s'annulent). */
export function moveInputOf(actions: ReadonlySet<MoveAction>, fastOption = false): MoveInput {
  const axis = (plus: MoveAction, minus: MoveAction): number => (actions.has(plus) ? 1 : 0) - (actions.has(minus) ? 1 : 0);
  return {
    forward: axis('avancer', 'reculer'),
    strafe: axis('droite', 'gauche'),
    turn: axis('tourner-droite', 'tourner-gauche'),
    fast: fastOption || actions.has('plus-vite'),
  };
}

/** Vrai si l'entrée ne demande aucun mouvement. */
export function isIdle(input: MoveInput): boolean {
  return input.forward === 0 && input.strafe === 0 && input.turn === 0;
}

/** Champs `<input>` où l'on tape du texte (une case à cocher laisse le clavier à la navigation). */
const TEXT_INPUT_TYPES: ReadonlySet<string> = new Set(['', 'text', 'search', 'email', 'number', 'password', 'url', 'tel']);

/** Élément où l'on tape du texte : le clavier lui appartient, pas à la navigation. */
export function isTypingTarget(
  target: { tagName?: string; isContentEditable?: boolean; type?: string } | null | undefined,
): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'INPUT') return TEXT_INPUT_TYPES.has((target.type ?? '').toLowerCase());
  return tag === 'TEXTAREA' || tag === 'SELECT';
}
