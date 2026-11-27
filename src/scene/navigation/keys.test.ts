import { describe, expect, it } from 'vitest';
import { isIdle, isTypingTarget, moveActionOf, moveInputOf, NO_MOVE, type MoveAction } from './keys';

describe('touches → actions', () => {
  it('ZQSD sur un clavier AZERTY (position des touches)', () => {
    expect(moveActionOf('KeyW', 'z')).toBe('avancer');
    expect(moveActionOf('KeyA', 'q')).toBe('gauche');
    expect(moveActionOf('KeyS', 's')).toBe('reculer');
    expect(moveActionOf('KeyD', 'd')).toBe('droite');
  });

  it('WASD sur un clavier QWERTY', () => {
    expect(moveActionOf('KeyW', 'w')).toBe('avancer');
    expect(moveActionOf('KeyA', 'a')).toBe('gauche');
    expect(moveActionOf('KeyS', 's')).toBe('reculer');
    expect(moveActionOf('KeyD', 'd')).toBe('droite');
  });

  it('flèches : avancer, reculer, tourner', () => {
    expect(moveActionOf('ArrowUp', 'ArrowUp')).toBe('avancer');
    expect(moveActionOf('ArrowDown', 'ArrowDown')).toBe('reculer');
    expect(moveActionOf('ArrowLeft', 'ArrowLeft')).toBe('tourner-gauche');
    expect(moveActionOf('ArrowRight', 'ArrowRight')).toBe('tourner-droite');
  });

  it('Maj, à gauche comme à droite : plus vite', () => {
    expect(moveActionOf('ShiftLeft', 'Shift')).toBe('plus-vite');
    expect(moveActionOf('ShiftRight', 'Shift')).toBe('plus-vite');
  });

  it('sans code connu, se rabat sur le caractère tapé (Z, W, Q, A, majuscules comprises)', () => {
    expect(moveActionOf('', 'Z')).toBe('avancer');
    expect(moveActionOf(undefined, 'w')).toBe('avancer');
    expect(moveActionOf('Unidentified', 'q')).toBe('gauche');
    expect(moveActionOf('', 'a')).toBe('gauche');
    expect(moveActionOf(undefined, 'ArrowLeft')).toBe('tourner-gauche');
  });

  it('les autres touches ne déplacent pas', () => {
    expect(moveActionOf('KeyE', 'e')).toBeNull();
    expect(moveActionOf('Space', ' ')).toBeNull();
    expect(moveActionOf('Escape', 'Escape')).toBeNull();
    expect(moveActionOf(undefined, undefined)).toBeNull();
    expect(moveActionOf('', 'constructor')).toBeNull();
  });
});

describe('touches enfoncées → mouvement', () => {
  const input = (...actions: MoveAction[]) => moveInputOf(new Set(actions));

  it('combine les axes', () => {
    expect(input('avancer', 'droite', 'tourner-gauche')).toEqual({ forward: 1, strafe: 1, turn: -1, fast: false });
    expect(input('reculer', 'gauche', 'tourner-droite')).toEqual({ forward: -1, strafe: -1, turn: 1, fast: false });
  });

  it('deux touches opposées s’annulent', () => {
    expect(input('avancer', 'reculer').forward).toBe(0);
    expect(isIdle(input('avancer', 'reculer'))).toBe(true);
  });

  it('plus vite : Maj enfoncée ou option cochée', () => {
    expect(input('avancer', 'plus-vite').fast).toBe(true);
    expect(moveInputOf(new Set<MoveAction>(['avancer']), true).fast).toBe(true);
    expect(isIdle(NO_MOVE)).toBe(true);
  });
});

describe('champ de saisie', () => {
  it('laisse le clavier aux champs de texte, pas aux cases à cocher ni aux boutons', () => {
    expect(isTypingTarget({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isTypingTarget({ tagName: 'input', type: 'search' })).toBe(true);
    expect(isTypingTarget({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isTypingTarget({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isTypingTarget({ tagName: 'BUTTON' })).toBe(false);
    expect(isTypingTarget({ tagName: 'CANVAS' })).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
