import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryAll, getPage, createPage, updatePage, getDatabase } from './notionClient.js';
import { CLASS_TYPES_DB } from './classTypes.js';
import { checkSpecialClassSetup, createSpecialClass, listSpecialClasses, updateSpecialClass, normalizeSpecialClassName, resolveSpecialClass } from './specialClasses.js';
import { getAuthRevision } from './authState.js';

vi.mock('./notionClient.js', () => ({ queryAll: vi.fn(), getPage: vi.fn(), createPage: vi.fn(), updatePage: vi.fn(), getDatabase: vi.fn() }));
vi.mock('./authState.js', () => ({ getAuthRevision: vi.fn(() => 0) }));

const schema = () => ({ properties: { 타이틀: { type: 'title' }, '수업 유형': { type: 'select', select: { options: ['1:1', '특강', '교재·자료', '행사', '기타'].map(name => ({ name })) } },
  '1인 단가': { type: 'number' }, '시간(분)': { type: 'number' }, 특강일: { type: 'date' } } });
const row = (overrides = {}) => ({ id: 'special-a', parent: { database_id: CLASS_TYPES_DB }, archived: false, in_trash: false,
  properties: { 타이틀: { title: [{ plain_text: '발음 특강' }] }, '수업 유형': { select: { name: '특강' } },
    '1인 단가': { number: 50000 }, '시간(분)': { number: 0 }, 특강일: { date: { start: '2026-12-03' } } }, ...overrides });
const dto = { id: 'special-a', name: '발음 특강', date: '2026-12-03', amount: 50000, itemKind: '특강', topic: '발음 특강', active: true };
const canonicalDto = { ...dto, name: '2026.12.03 · 발음 특강' };
const itemRow = (itemKind, { id = 'item-a', name = '같은 항목', amount = 50000 } = {}) => {
  const item = row({ id });
  item.properties['수업 유형'].select.name = itemKind;
  item.properties['타이틀'].title = [{ plain_text: name }];
  item.properties['1인 단가'].number = amount;
  return item;
};

beforeEach(() => {
  getAuthRevision.mockReturnValue(0);
  vi.clearAllMocks(); getDatabase.mockResolvedValue(schema()); getPage.mockResolvedValue(row());
  queryAll.mockResolvedValue([row()]); createPage.mockImplementation(async (_database, properties) => row({ properties: { ...row().properties, ...properties } })); updatePage.mockResolvedValue(row());
});

describe('resolve special class when saving a payment', () => {
  it.each([
    ['  발음 \t 특강\n', '발음특강'], ['ＡＢＣ　특강', 'abc특강'], ['ABC 특강', 'abc특강'],
    ['발음 특강', '발음특강'],
  ])('normalizes compatibility characters, case and all whitespace: %s', (name, normalized) => {
    expect(normalizeSpecialClassName(name)).toBe(normalized);
  });

  it('기타·특강에 원데이 상품을 생성하거나 재사용·이름 변경하지 않는다', async () => {
    const input = { name: '원데이 클레스 7만 원', itemKind: '기타', amount: 70000 };
    await expect(createSpecialClass(input)).rejects.toThrow('수업료 결제');
    await expect(resolveSpecialClass({ ...input, itemKind: '특강', date: '2026-12-21' })).rejects.toThrow('수업료 결제');
    await expect(updateSpecialClass(dto.id, input)).rejects.toThrow('수업료 결제');
    expect(createPage).not.toHaveBeenCalled(); expect(updatePage).not.toHaveBeenCalled();
  });

  it('reuses the same day and normalized topic while preserving an older title and price', async () => {
    expect(await resolveSpecialClass({ name: ' 발음특강 ', date: '2026-12-03', amount: 30000 }))
      .toEqual({ item: dto, created: false });
    expect(queryAll).toHaveBeenCalledOnce();
    expect(createPage).not.toHaveBeenCalled(); expect(updatePage).not.toHaveBeenCalled();
  });

  it('creates only a missing catalog row and returns its actual DTO', async () => {
    queryAll.mockResolvedValueOnce([]);
    expect(await resolveSpecialClass({ name: ' 발음 특강 ', date: '2026-12-03', amount: 50000 }))
      .toEqual({ item: canonicalDto, created: true });
    expect(createPage).toHaveBeenCalledExactlyOnceWith(CLASS_TYPES_DB, {
      타이틀: { title: [{ text: { content: '2026.12.03 · 발음 특강' } }] }, '1인 단가': { number: 50000 },
      특강일: { date: { start: '2026-12-03' } }, '수업 유형': { select: { name: '특강' } }, '시간(분)': { number: 0 },
    });
    expect(updatePage).not.toHaveBeenCalled();
  });

  it('creates another dated lecture for the same topic on a different day', async () => {
    expect(await resolveSpecialClass({ name: '발음 특강', date: '2026-12-04', amount: 30000 })).toEqual({
      item: { ...dto, name: '2026.12.04 · 발음 특강', date: '2026-12-04', amount: 30000 }, created: true,
    });
    expect(createPage).toHaveBeenCalledOnce();
    expect(updatePage).not.toHaveBeenCalled();
  });

  it('does not reuse an undated legacy catalog for a new dated lecture', async () => {
    const legacy = row(); legacy.properties.특강일.date = null; queryAll.mockResolvedValueOnce([legacy]);
    const result = await resolveSpecialClass({ name: '발음 특강', date: '2026-12-03', amount: 50000 });
    expect(result).toEqual({ item: canonicalDto, created: true });
    expect(updatePage).not.toHaveBeenCalled();
  });

  it('reuses a canonical title by topic without adding the date prefix twice', async () => {
    const canonical = row(); canonical.properties.타이틀.title = [{ plain_text: canonicalDto.name }];
    queryAll.mockResolvedValueOnce([canonical]);
    expect(await resolveSpecialClass({ name: '발음특강', date: '2026-12-03', amount: 1 }))
      .toEqual({ item: canonicalDto, created: false });
    expect(createPage).not.toHaveBeenCalled();
  });

  it('separates in-flight resolutions for the same topic on different days', async () => {
    const finish = [];
    queryAll.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    const first = resolveSpecialClass({ name: '발음 특강', date: '2026-12-03', amount: 50000 });
    const second = resolveSpecialClass({ name: '발음특강', date: '2026-12-04', amount: 50000 });
    await vi.waitFor(() => expect(queryAll).toHaveBeenCalledTimes(2));
    finish.forEach(resolve => resolve([]));
    const result = await Promise.all([first, second]);
    expect(result.map(({ item }) => [item.name, item.date])).toEqual([
      ['2026.12.03 · 발음 특강', '2026-12-03'], ['2026.12.04 · 발음특강', '2026-12-04'],
    ]);
    expect(createPage).toHaveBeenCalledTimes(2);
  });

  it('does not guess among multiple normalized matches', async () => {
    const duplicate = row({ id: 'special-b' }); duplicate.properties.타이틀.title = [{ plain_text: '발음특강' }];
    queryAll.mockResolvedValueOnce([row(), duplicate]);
    await expect(resolveSpecialClass({ date: '2026-12-03', name: '발음 특강', amount: 0 })).rejects
      .toMatchObject({ code: 'special_class_name_ambiguous', message: expect.stringContaining('목록에서 직접 선택') });
    expect(createPage).not.toHaveBeenCalled(); expect(updatePage).not.toHaveBeenCalled();
  });

  it('shares one in-flight normalized-name resolution in the same session', async () => {
    let finish;
    queryAll.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const first = resolveSpecialClass({ name: '발음 특강', date: '2026-12-03', amount: 50000 });
    const second = resolveSpecialClass({ date: '2026-12-03', name: '발음특강', amount: 30000 });
    await vi.waitFor(() => expect(queryAll).toHaveBeenCalledOnce());
    finish([]);
    expect(await Promise.all([first, second])).toEqual([{ item: canonicalDto, created: true }, { item: canonicalDto, created: true }]);
    expect(createPage).toHaveBeenCalledOnce();
  });

  it('always looks up again after completion instead of returning a cached catalog snapshot', async () => {
    const updated = row(); updated.properties['1인 단가'].number = 60000;
    queryAll.mockResolvedValueOnce([row()]).mockResolvedValueOnce([updated]);
    await resolveSpecialClass({ date: '2026-12-03', name: '발음특강', amount: 1 });
    expect(await resolveSpecialClass({ date: '2026-12-03', name: '발음특강', amount: 1 }))
      .toEqual({ item: { ...dto, amount: 60000 }, created: false });
    expect(queryAll).toHaveBeenCalledTimes(2);
    expect(createPage).not.toHaveBeenCalled();
  });

  it('recovers a lost catalog POST response by reusing the row found on the next fresh lookup', async () => {
    queryAll.mockResolvedValueOnce([]).mockResolvedValueOnce([row()]);
    createPage.mockRejectedValueOnce(new Error('등록 응답을 받지 못했어요.'));
    await expect(resolveSpecialClass({ date: '2026-12-03', name: '발음 특강', amount: 50000 })).rejects.toThrow('등록 응답');
    expect(await resolveSpecialClass({ date: '2026-12-03', name: '발음특강', amount: 30000 })).toEqual({ item: dto, created: false });
    expect(queryAll).toHaveBeenCalledTimes(2);
    expect(createPage).toHaveBeenCalledOnce();
  });

  it('does not create when the fresh lookup fails', async () => {
    queryAll.mockRejectedValueOnce(new Error('목록 조회 실패'));
    await expect(resolveSpecialClass({ date: '2026-12-03', name: '발음 특강', amount: 1 })).rejects.toThrow('목록 조회 실패');
    expect(createPage).not.toHaveBeenCalled();
  });

  it.each([
    undefined, null, [], {}, { name: '', amount: 1 }, { name: 'a'.repeat(121), amount: 1 },
    { name: '발음', amount: '50000' }, { name: '발음', amount: -1 }, { name: '발음', amount: 0.5 },
    { name: '발음', amount: Infinity }, { name: '발음', amount: 1000000001 },
    { name: '발음', amount: 1, date: null }, { name: '발음', amount: 1, date: '2026-02-30' },
    { name: '발음', amount: 1, studentId: 'not-a-student-registration' },
  ])('rejects invalid input before any lookup or write: %j', async input => {
    await expect(resolveSpecialClass(input)).rejects.toThrow('이름·날짜·금액');
    expect(getDatabase).not.toHaveBeenCalled(); expect(queryAll).not.toHaveBeenCalled();
    expect(createPage).not.toHaveBeenCalled(); expect(updatePage).not.toHaveBeenCalled();
  });

  it('does not carry a resolution over a changed login session', async () => {
    queryAll.mockImplementationOnce(async () => { getAuthRevision.mockReturnValue(1); return []; });
    await expect(resolveSpecialClass({ date: '2026-12-03', name: '발음 특강', amount: 1 })).rejects.toMatchObject({ status: 401 });
    expect(createPage).not.toHaveBeenCalled();
  });

  it.each([undefined, '', '2026-02-30'])('requires the date %j before resolving a new lecture', async date => {
    await expect(resolveSpecialClass({ name: '발음 특강', date, amount: 1 })).rejects.toThrow('이름·날짜·금액');
    expect(queryAll).not.toHaveBeenCalled(); expect(createPage).not.toHaveBeenCalled();
  });
});

describe('special class setup and list', () => {
  it('requires actual typed metadata and the exact special category', async () => {
    expect(await checkSpecialClassSetup()).toBe(true);
    const wrong = schema(); wrong.properties['수업 유형'].select.options = [{ name: '특강 수업' }]; getDatabase.mockResolvedValueOnce(wrong);
    expect(await checkSpecialClassSetup()).toBe(false);
    for (const name of ['타이틀', '수업 유형', '1인 단가', '시간(분)', '특강일']) {
      const missing = schema(); delete missing.properties[name]; getDatabase.mockResolvedValueOnce(missing);
      expect(await checkSpecialClassSetup()).toBe(false);
    }
  });
  it('queries only special rows with date-desc/title-asc and removes inactive or other categories', async () => {
    const ordinary = row(); ordinary.properties['수업 유형'].select.name = '1:1';
    queryAll.mockResolvedValueOnce([row(), itemRow('교재·자료'), itemRow('행사'), itemRow('기타'),
      row({ id: 'archived', archived: true }), row({ id: 'trashed', in_trash: true }), ordinary]);
    expect(await listSpecialClasses()).toEqual([dto]);
    expect(queryAll).toHaveBeenCalledWith(CLASS_TYPES_DB, { property: '수업 유형', select: { equals: '특강' } }, [
      { property: '특강일', direction: 'descending' }, { property: '타이틀', direction: 'ascending' },
    ]);
  });
  it('fails clearly before listing or writing when metadata is unprepared', async () => {
    getDatabase.mockResolvedValue({ properties: {} });
    for (const action of [listSpecialClasses, () => createSpecialClass({ name: '발음', date: '2026-12-03', amount: 0 }), () => updateSpecialClass('special-a', { amount: 0 })]) {
      await expect(action()).rejects.toMatchObject({ code: 'special_class_setup_required' });
    }
    expect(queryAll).not.toHaveBeenCalled(); expect(createPage).not.toHaveBeenCalled(); expect(updatePage).not.toHaveBeenCalled();
  });
  it('keeps zero amounts and optional empty dates without inventing defaults', async () => {
    const free = row(); free.properties['1인 단가'].number = 0; free.properties['특강일'].date = null;
    queryAll.mockResolvedValueOnce([free]); expect(await listSpecialClasses()).toEqual([{ ...dto, date: '', amount: 0 }]);
  });
});

describe('one-off payment catalog kinds', () => {
  const kinds = ['특강', '교재·자료', '행사', '기타'];

  it('keeps lecture-only setup compatible while payment setup requires all four exact options', async () => {
    const lectureOnly = schema();
    lectureOnly.properties['수업 유형'].select.options = [{ name: '특강' }];
    getDatabase.mockResolvedValue(lectureOnly);
    expect(await checkSpecialClassSetup()).toBe(true);
    expect(await checkSpecialClassSetup({ includePaymentItems: true })).toBe(false);
    getDatabase.mockResolvedValue(schema());
    expect(await checkSpecialClassSetup({ includePaymentItems: true })).toBe(true);
    for (const missingKind of kinds) {
      const incomplete = schema();
      incomplete.properties['수업 유형'].select.options = incomplete.properties['수업 유형'].select.options.filter(option => option.name !== missingKind);
      getDatabase.mockResolvedValueOnce(incomplete);
      expect(await checkSpecialClassSetup({ includePaymentItems: true })).toBe(false);
    }
  });

  it('payment lookup requests all four kinds and returns typed DTOs without ordinary or inactive rows', async () => {
    const items = kinds.map((kind, index) => itemRow(kind, { id: `item-${index}` }));
    const inactive = itemRow('행사', { id: 'inactive' }); inactive.archived = true;
    queryAll.mockResolvedValueOnce([...items, itemRow('1:1'), itemRow('잘못된 종류'), inactive]);
    const result = await listSpecialClasses({ includePaymentItems: true });
    expect(result.map(item => [item.id, item.itemKind])).toEqual(kinds.map((kind, index) => [`item-${index}`, kind]));
    expect(queryAll).toHaveBeenCalledWith(CLASS_TYPES_DB, { or: kinds.map(kind => ({ property: '수업 유형', select: { equals: kind } })) }, [
      { property: '특강일', direction: 'descending' }, { property: '타이틀', direction: 'ascending' },
    ]);
  });

  it.each(['교재·자료', '행사', '기타'])('stores the selected %s kind and returns it in the catalog DTO', async itemKind => {
    createPage.mockResolvedValueOnce(itemRow(itemKind, { name: '새 결제 항목' }));
    expect(await createSpecialClass({ name: ' 새 결제 항목 ', amount: 50000, itemKind })).toEqual({
      id: 'item-a', name: '새 결제 항목', topic: '새 결제 항목', date: '2026-12-03', amount: 50000, itemKind, active: true,
    });
    expect(createPage).toHaveBeenCalledWith(CLASS_TYPES_DB, {
      타이틀: { title: [{ text: { content: '새 결제 항목' } }] }, '1인 단가': { number: 50000 }, 특강일: { date: null },
      '수업 유형': { select: { name: itemKind } }, '시간(분)': { number: 0 },
    });
  });

  it.each(kinds)('resolves only the %s row when other kinds have the same normalized name', async itemKind => {
    queryAll.mockResolvedValueOnce(kinds.map((kind, index) => itemRow(kind, { id: `same-${index}`, name: '같은 항목' })));
    const result = await resolveSpecialClass({ date: '2026-12-03', name: '같은항목', amount: 1, itemKind });
    expect(result).toEqual({ item: { id: `same-${kinds.indexOf(itemKind)}`, name: '같은 항목', topic: '같은 항목', date: '2026-12-03', amount: 50000, itemKind, active: true }, created: false });
    expect(createPage).not.toHaveBeenCalled();
  });

  it('creates a separate kind instead of reusing a same-name row from another kind', async () => {
    queryAll.mockResolvedValueOnce([itemRow('교재·자료', { id: 'book', name: '중국어 여행' })]);
    createPage.mockResolvedValueOnce(itemRow('행사', { id: 'event', name: '중국어 여행', amount: 30000 }));
    expect(await resolveSpecialClass({ date: '2026-12-03', name: '중국어여행', amount: 30000, itemKind: '행사' })).toEqual({
      item: { id: 'event', name: '중국어 여행', topic: '중국어 여행', date: '2026-12-03', amount: 30000, itemKind: '행사', active: true }, created: true,
    });
    expect(createPage).toHaveBeenCalledOnce();
  });

  it('separates concurrent normalized-name resolutions by kind', async () => {
    const finish = [];
    queryAll.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
    createPage.mockImplementation(async (_database, properties) => itemRow(properties['수업 유형'].select.name, {
      id: `created-${properties['수업 유형'].select.name}`, name: properties['타이틀'].title[0].text.content,
      amount: properties['1인 단가'].number,
    }));
    const book = resolveSpecialClass({ date: '2026-12-03', name: '동시 항목', amount: 50000, itemKind: '교재·자료' });
    const event = resolveSpecialClass({ date: '2026-12-03', name: '동시항목', amount: 30000, itemKind: '행사' });
    await vi.waitFor(() => expect(queryAll).toHaveBeenCalledTimes(2));
    finish.forEach(resolve => resolve([]));
    const result = await Promise.all([book, event]);
    expect(result.map(resolved => [resolved.item.itemKind, resolved.item.amount, resolved.created])).toEqual([
      ['교재·자료', 50000, true], ['행사', 30000, true],
    ]);
    expect(createPage).toHaveBeenCalledTimes(2);
  });

  it.each([null, '', '1:1', '특강 수업', '교재', 123])('rejects unsupported itemKind %j before listing or creating', async itemKind => {
    for (const action of [createSpecialClass, resolveSpecialClass]) {
      await expect(action({ name: '새 결제 항목', amount: 1, itemKind })).rejects.toThrow('항목 종류');
    }
    expect(getDatabase).not.toHaveBeenCalled(); expect(queryAll).not.toHaveBeenCalled();
    expect(createPage).not.toHaveBeenCalled();
  });

  it('does not accept a create response that belongs to a different kind', async () => {
    createPage.mockResolvedValueOnce(itemRow('행사'));
    await expect(createSpecialClass({ name: '새 항목', amount: 1, itemKind: '교재·자료' })).rejects.toThrow('항목 종류가 일치하지');
  });

  it.each(kinds)('updates a catalog kind to %s only when that change is explicit', async itemKind => {
    getPage.mockResolvedValueOnce(itemRow('교재·자료'));
    updatePage.mockResolvedValueOnce(itemRow(itemKind));
    expect((await updateSpecialClass('item-a', { itemKind })).itemKind).toBe(itemKind);
    expect(updatePage).toHaveBeenCalledWith('item-a', {
      타이틀: { title: [{ text: { content: itemKind === '특강' ? '2026.12.03 · 같은 항목' : '같은 항목' } }] }, '1인 단가': { number: 50000 },
      특강일: { date: { start: '2026-12-03' } }, '수업 유형': { select: { name: itemKind } },
    });
  });

  it('preserves a non-lecture kind during an amount-only edit', async () => {
    getPage.mockResolvedValueOnce(itemRow('기타'));
    updatePage.mockResolvedValueOnce(itemRow('기타', { amount: 60000 }));
    expect((await updateSpecialClass('item-a', { amount: 60000 })).itemKind).toBe('기타');
    expect(updatePage.mock.calls[0][1]).not.toHaveProperty('수업 유형');
  });

  it('preserves the backend conflict when a scheduled lecture cannot change kind', async () => {
    const conflict = Object.assign(new Error('수업 일정에 연결된 특강은 다른 결제 항목 종류로 변경할 수 없습니다.'), { status: 409 });
    updatePage.mockRejectedValueOnce(conflict);
    await expect(updateSpecialClass('special-a', { itemKind: '교재·자료' })).rejects.toBe(conflict);
    expect(conflict.status).toBe(409);
  });

  it('does not write a kind change after the login revision changes while reading the row', async () => {
    getPage.mockImplementationOnce(async () => { getAuthRevision.mockReturnValue(1); return row(); });
    await expect(updateSpecialClass('special-a', { itemKind: '기타' })).rejects.toMatchObject({ status: 401 });
    expect(updatePage).not.toHaveBeenCalled();
  });
});

describe('create special class', () => {
  it('counts the 13-character date prefix within the existing 120-character title limit', async () => {
    const result = await createSpecialClass({ name: '가'.repeat(107), date: '2026-12-03', amount: 0 });
    expect(result.name).toHaveLength(120);
    expect(result.topic).toHaveLength(107);
    vi.clearAllMocks();
    await expect(createSpecialClass({ name: '가'.repeat(108), date: '2026-12-03', amount: 0 })).rejects.toThrow('이름·날짜·금액');
    expect(getDatabase).not.toHaveBeenCalled(); expect(createPage).not.toHaveBeenCalled();
  });
  it('stores the category, zero duration, and a single catalog row without touching payments', async () => {
    const created = row(); created.properties['타이틀'].title = [{ text: { content: '2026.12.03 · 발음 특강' } }]; createPage.mockResolvedValueOnce(created);
    expect(await createSpecialClass({ name: '  발음 특강  ', date: '2026-12-03', amount: 50000 })).toEqual(canonicalDto);
    expect(createPage).toHaveBeenCalledWith(CLASS_TYPES_DB, { 타이틀: { title: [{ text: { content: '2026.12.03 · 발음 특강' } }] },
      '1인 단가': { number: 50000 }, 특강일: { date: { start: '2026-12-03' } },
      '수업 유형': { select: { name: '특강' } }, '시간(분)': { number: 0 } });
    expect(updatePage).not.toHaveBeenCalled();
  });
  it.each([
    { name: '', amount: 1 }, { name: 'a'.repeat(121), amount: 1 }, { name: '발음', amount: '50000' },
    { name: '발음', amount: -1 }, { name: '발음', amount: 1.5 }, { name: '발음', amount: 1_000_000_001 },
    { name: '발음', amount: Infinity }, { name: '발음', amount: 1, date: '2026-02-29' },
    { name: '발음', amount: 1, date: '2026-12-03T10:00:00Z' }, { name: '발음', amount: 1, date: null },
    { name: '발음', amount: 1, classType: '1:1' },
  ])('rejects malformed input before any API operation: %j', async input => {
    await expect(createSpecialClass(input)).rejects.toThrow();
    expect(getDatabase).not.toHaveBeenCalled(); expect(createPage).not.toHaveBeenCalled();
  });
});

describe('update special class', () => {
  it('reads and verifies the row, updates partial metadata, and preserves category and past payment snapshots', async () => {
    const updated = row(); updated.properties['1인 단가'].number = 60000; updatePage.mockResolvedValueOnce(updated);
    expect(await updateSpecialClass('special-a', { amount: 60000, active: true })).toEqual({ ...dto, amount: 60000 });
    expect(getPage).toHaveBeenCalledWith('special-a');
    expect(updatePage).toHaveBeenCalledWith('special-a', { 타이틀: { title: [{ text: { content: '발음 특강' } }] },
      '1인 단가': { number: 60000 }, 특강일: { date: { start: '2026-12-03' } } });
    expect(queryAll).not.toHaveBeenCalled(); expect(createPage).not.toHaveBeenCalled();
  });
  it('preserves an unchanged legacy title when an editor submits its topic and date', async () => {
    await updateSpecialClass('special-a', { name: dto.topic, date: dto.date, amount: 60000 });
    expect(updatePage.mock.calls[0][1].타이틀.title[0].text.content).toBe(dto.name);
  });
  it('changes the day of a canonical catalog without retaining the old prefix', async () => {
    const canonical = row(); canonical.properties.타이틀.title = [{ plain_text: canonicalDto.name }];
    getPage.mockResolvedValueOnce(canonical);
    await updateSpecialClass('special-a', { date: '2026-12-04' });
    expect(updatePage.mock.calls[0][1].타이틀.title[0].text.content).toBe('2026.12.04 · 발음 특강');
  });
  it('does not clear a dated identity, preserves an undated legacy edit, and accepts a real leap day', async () => {
    await expect(updateSpecialClass('special-a', { date: '' })).rejects.toThrow('이름·날짜·금액');
    const legacy = row(); legacy.properties['특강일'].date = null;
    getPage.mockResolvedValueOnce(legacy); updatePage.mockResolvedValueOnce(legacy);
    expect((await updateSpecialClass('special-a', { amount: 50000 })).date).toBe('');
    const updated = row(); updated.properties['특강일'].date = { start: '2028-02-29' }; updatePage.mockResolvedValueOnce(updated);
    expect((await updateSpecialClass('special-a', { date: '2028-02-29' })).date).toBe('2028-02-29');
    expect(updatePage.mock.calls.at(-1)[1].타이틀.title[0].text.content).toBe('2028.02.29 · 발음 특강');
  });
  it.each(['foreign', 'ordinary', 'archived', 'trashed'])('blocks %s rows without writing', async kind => {
    const existing = row();
    if (kind === 'foreign') existing.parent.database_id = 'another-db';
    if (kind === 'ordinary') existing.properties['수업 유형'].select.name = '1:1';
    if (kind === 'archived') existing.archived = true;
    if (kind === 'trashed') existing.in_trash = true;
    getPage.mockResolvedValueOnce(existing);
    await expect(updateSpecialClass('special-a', { amount: 0 })).rejects.toThrow('수정할 수 있는 특강');
    expect(updatePage).not.toHaveBeenCalled();
  });
  it('rejects active-state changes and category reclassification', async () => {
    await expect(updateSpecialClass('special-a', { active: false })).rejects.toThrow('사용 상태');
    await expect(updateSpecialClass('special-a', { category: '일반' })).rejects.toThrow();
    expect(updatePage).not.toHaveBeenCalled();
  });
});
