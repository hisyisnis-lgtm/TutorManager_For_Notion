import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import catalog from '../../../03_data/panda/wardrobe.json';
import { EMPTY_PANDA_WARDROBE, PANDA_ART_VIEWBOX, PANDA_PART_BOUNDS, PANDA_PART_LAYERS, PANDA_PART_RARITIES, PANDA_STICKER_SPEC, PANDA_WARDROBE_EXPRESSIONS, PANDA_WARDROBE_ITEMS, PANDA_WARDROBE_SETS, getPandaItem, getPandaLevelInfo, getPandaWardrobeArtworkUrl, getPandaWardrobeStorageKey, getWearablePandaWardrobe, pandaEquippedToWardrobe, pandaWardrobeForSet, readPandaWardrobe, sanitizePandaWardrobe, savePandaWardrobe } from './pandaWardrobe.js';

beforeEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

describe('랴오랴오 옷장 해금과 저장', () => {
  it.each([[0, 1, 3], [3, 2, 20], [111, 5, 112], [112, 6, 152], [151, 6, 152], [152, 7, 192], [191, 7, 192], [192, 8, 232], [231, 8, 232], [232, 9, 272]])(
    '먹이 %i에서 Lv.%i이고 다음 레벨은 %i에 열린다', (fed, level, nextAt) => {
      expect(getPandaLevelInfo(fed)).toMatchObject({ level, nextAt });
    },
  );

  it('성체 전에는 모든 파츠를 숨기고 각 세트 해금 경계를 적용한다', () => {
    const mixed = { ...EMPTY_PANDA_WARDROBE, hat: 'gardener', costume: 'strawberry', neck: 'reader', hand: 'reader' };
    expect(getWearablePandaWardrobe(mixed, 111)).toEqual(EMPTY_PANDA_WARDROBE);
    expect(getWearablePandaWardrobe(mixed, 112)).toEqual({ ...EMPTY_PANDA_WARDROBE, hat: 'gardener' });
    expect(getWearablePandaWardrobe(mixed, 151)).toEqual({ ...EMPTY_PANDA_WARDROBE, hat: 'gardener' });
    expect(getWearablePandaWardrobe(mixed, 152)).toEqual({ ...EMPTY_PANDA_WARDROBE, hat: 'gardener', costume: 'strawberry' });
    expect(getWearablePandaWardrobe(mixed, 191)).toEqual({ ...EMPTY_PANDA_WARDROBE, hat: 'gardener', costume: 'strawberry' });
    expect(getWearablePandaWardrobe(mixed, 192)).toEqual(mixed);
  });

  it('다른 학생·QA의 저장소를 건드리지 않으며 재접속하면 복원한다', () => {
    savePandaWardrobe('student-a', pandaWardrobeForSet('gardener'));
    savePandaWardrobe('qa-student', pandaWardrobeForSet('reader'));
    expect(readPandaWardrobe('student-a')).toEqual(pandaWardrobeForSet('gardener'));
    expect(readPandaWardrobe('student-b')).toEqual(EMPTY_PANDA_WARDROBE);
    expect(readPandaWardrobe('qa-student')).toEqual(pandaWardrobeForSet('reader'));
    expect(getPandaWardrobeStorageKey('student-a')).not.toBe(getPandaWardrobeStorageKey('qa-student'));
  });

  it('표정은 해금 기준과 지정 부위가 맞을 때만 착용하고 기존 착장은 기본 표정으로 읽는다', () => {
    const mixed = { ...pandaWardrobeForSet('gardener'), face: 'expr-wink' };
    expect(getWearablePandaWardrobe(mixed, 111)).toEqual(EMPTY_PANDA_WARDROBE);
    expect(getWearablePandaWardrobe(mixed, 112)).toEqual(mixed);
    expect(sanitizePandaWardrobe({ hat: 'expr-wink', face: 'gardener' })).toEqual(EMPTY_PANDA_WARDROBE);
    expect(pandaEquippedToWardrobe({ face: 'expr-wink:face', hand: 'expr-wink:face' })).toEqual({ ...EMPTY_PANDA_WARDROBE, face: 'expr-wink' });
    expect(readPandaWardrobe('student').face).toBeNull();
    expect(savePandaWardrobe('student', mixed)).toBe(true);
    expect(readPandaWardrobe('student')).toEqual(mixed);
  });

  it('손상되거나 모르는 파츠가 저장되어도 안전하게 기본 착장으로 돌아간다', () => {
    localStorage.setItem(getPandaWardrobeStorageKey('student'), 'broken');
    expect(readPandaWardrobe('student')).toEqual(EMPTY_PANDA_WARDROBE);
    localStorage.setItem(getPandaWardrobeStorageKey('student'), JSON.stringify({ equipped: { hat: 'unknown', hand: 'reader' } }));
    expect(readPandaWardrobe('student')).toEqual({ ...EMPTY_PANDA_WARDROBE, hand: 'reader' });
  });

  it('저장 실패를 성공으로 보고하지 않는다', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    expect(savePandaWardrobe('student', pandaWardrobeForSet('gardener'))).toBe(false);
    vi.restoreAllMocks();
  });
});

describe('공통 파츠 카탈로그 계약', () => {
  it('코스튬은 의상 파츠 4종을, 각 표정은 표정 상품 하나를 제공한다', () => {
    for (const set of PANDA_WARDROBE_SETS) {
      expect(PANDA_WARDROBE_ITEMS.filter(item => item.setId === set.id).map(item => item.slot).sort()).toEqual(['costume', 'hand', 'hat', 'neck']);
    }
    expect(getPandaItem('expr-wink:face')).toMatchObject({ name: '윙크', price: 4, minFed: 112, rarity: 'common' });
    for (const expression of PANDA_WARDROBE_EXPRESSIONS) {
      expect(PANDA_WARDROBE_ITEMS.filter(item => item.setId === expression.id).map(item => item.slot)).toEqual(['face']);
      expect(getPandaLevelInfo(expression.minFed).level).toBe(expression.level);
    }
  });

  it('제작된 모든 아이템에 정확히 한 슬롯·레이어·유효 경계가 있고 실제 SVG가 존재한다', () => {
    const layers = Object.values(PANDA_PART_LAYERS).flat();
    expect(new Set(layers).size).toBe(layers.length);
    expect([...layers].sort()).toEqual([...catalog.art.layerOrder].sort());
    expect(Object.keys(PANDA_PART_BOUNDS).sort()).toEqual(PANDA_WARDROBE_ITEMS.map(item => item.id).sort());
    expect(new Set(PANDA_WARDROBE_ITEMS.map(item => item.id)).size).toBe(PANDA_WARDROBE_ITEMS.length);
    for (const item of PANDA_WARDROBE_ITEMS) {
      const [x, y, width, height] = PANDA_PART_BOUNDS[item.id];
      expect([x, y, width, height].every(Number.isFinite)).toBe(true);
      expect(width).toBeGreaterThan(0); expect(height).toBeGreaterThan(0);
      expect(x).toBeGreaterThanOrEqual(0); expect(y).toBeGreaterThanOrEqual(0);
      expect(x + width).toBeLessThanOrEqual(PANDA_ART_VIEWBOX[2]);
      expect(y + height).toBeLessThanOrEqual(PANDA_ART_VIEWBOX[3]);
      for (const layer of PANDA_PART_LAYERS[item.slot]) {
        const baseUrl = `/panda/wardrobe/${item.setId}-${layer}.svg`;
        const revisedSideEye = item.setId === 'expr-side-eye' && layer === 'face';
        const url = getPandaWardrobeArtworkUrl(item.setId, layer);
        expect(url).toBe(revisedSideEye ? '/panda/wardrobe/expr-side-eye-face-v2.svg' : baseUrl);
        const source = readFileSync(path.resolve(process.cwd(), 'public', url.slice(1)), 'utf8');
        expect(source).toContain(`viewBox="${PANDA_ART_VIEWBOX.join(' ')}"`);
        expect(source).not.toMatch(/<(?:image|script|foreignObject)\b/);
        if (revisedSideEye) {
          const previous = readFileSync(path.resolve(process.cwd(), 'public', baseUrl.slice(1)), 'utf8');
          expect(previous).toContain(`viewBox="${PANDA_ART_VIEWBOX.join(' ')}"`);
          expect(source).not.toBe(previous);
        }
      }
    }
  });

  it('세트의 해금 레벨·먹이 경계·기획 등급과 성장 정책이 일치한다', () => {
    for (const set of PANDA_WARDROBE_SETS) {
      expect(getPandaLevelInfo(set.minFed).level).toBe(set.level);
      expect(getPandaLevelInfo(set.minFed - 1).level).toBe(set.level - 1);
      expect(set.level).toBeGreaterThanOrEqual(PANDA_PART_RARITIES[set.rarity].minLevel);
      expect(set.level).toBeLessThanOrEqual(PANDA_PART_RARITIES[set.rarity].maxLevel);
      expect(set.sourceFile).toMatch(/^[^/\\]+\.(ai|png)$/);
    }
    expect(catalog.growth.thresholds).toHaveLength(catalog.growth.adultLevel);
    expect(catalog.growth.thresholds.every((value, i, values) => Number.isSafeInteger(value) && (i === 0 ? value === 0 : value > values[i - 1]))).toBe(true);
    expect(catalog.slots.every(slot => Number.isSafeInteger(slot.price) && slot.price > 0)).toBe(true);
    expect(PANDA_STICKER_SPEC.width).toBeGreaterThan(0);
    expect(PANDA_STICKER_SPEC.height).toBeGreaterThan(0);
  });
});
