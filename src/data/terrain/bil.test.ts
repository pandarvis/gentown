import { describe, expect, it } from 'vitest';
import { decodeBil32, RGE_ALTI_NO_DATA } from './bil';

/** Encode des flottants 32 bits, dans l'ordre d'octets voulu. */
function encode(values: number[], littleEndian = true): ArrayBuffer {
  const buffer = new ArrayBuffer(values.length * 4);
  const view = new DataView(buffer);
  values.forEach((v, i) => view.setFloat32(i * 4, v, littleEndian));
  return buffer;
}

describe('decodeBil32', () => {
  it('lit des flottants petit-boutistes par défaut, ligne par ligne', () => {
    const values = decodeBil32(encode([152.5, 153.25, 154, 155.75, 156.5, 160]), 3, 2);
    expect(Array.from(values)).toEqual([152.5, 153.25, 154, 155.75, 156.5, 160]);
  });

  it('décode les octets réellement renvoyés par le service (152,9 m = d9 ea 18 43)', () => {
    const bytes = new Uint8Array([0xd9, 0xea, 0x18, 0x43]);
    expect(decodeBil32(bytes.buffer, 1, 1)[0]).toBeCloseTo(152.917, 3);
  });

  it('lit aussi le gros-boutiste quand on le demande', () => {
    const buffer = encode([138.5, 170.25], false);
    expect(Array.from(decodeBil32(buffer, 2, 1, { littleEndian: false }))).toEqual([138.5, 170.25]);
    // Lu dans le mauvais ordre, ce ne sont plus les mêmes altitudes.
    const wrong = Array.from(decodeBil32(buffer, 2, 1));
    expect(wrong[0]).not.toBeCloseTo(138.5, 0);
    expect(wrong[1]).not.toBeCloseTo(170.25, 0);
  });

  it('remplace la valeur sans donnée (−99 999) par NaN', () => {
    const values = decodeBil32(encode([RGE_ALTI_NO_DATA, 12, RGE_ALTI_NO_DATA, 0]), 2, 2);
    expect(Number.isNaN(values[0])).toBe(true);
    expect(values[1]).toBe(12);
    expect(Number.isNaN(values[2])).toBe(true);
    expect(values[3]).toBe(0);
  });

  it('écarte les valeurs non finies ou invraisemblables', () => {
    const values = decodeBil32(encode([NaN, Infinity, -50_000, 9_000, -3]), 5, 1);
    expect(Array.from(values.subarray(0, 4)).every(Number.isNaN)).toBe(true);
    expect(values[4]).toBe(-3);
  });

  it('accepte une autre valeur sans donnée', () => {
    const values = decodeBil32(encode([-9999, 5]), 2, 1, { noDataValue: -9999 });
    expect(Number.isNaN(values[0])).toBe(true);
    expect(values[1]).toBe(5);
  });

  it('refuse une taille qui ne correspond pas aux dimensions', () => {
    expect(() => decodeBil32(encode([1, 2, 3]), 2, 2)).toThrow(RangeError);
    expect(() => decodeBil32(new ArrayBuffer(0), 0, 0)).toThrow(RangeError);
  });
});
