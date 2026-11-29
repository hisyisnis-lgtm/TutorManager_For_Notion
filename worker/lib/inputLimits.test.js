import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { findInputLimitIssue, withInputLimits } from './inputLimits.js';
import { HomeworkSubmitSchema, IncomingGameDataSchema, GameDataSchema } from './schemas.js';

describe('JSON validation work limits', () => {
  it('rejects an oversized collection before reading or validating its children', () => {
    const input = Array(4).fill(null);
    Object.defineProperty(input, 0, { get: () => { throw new Error('children must not be read'); } });
    const parse = vi.fn();
    const schema = withInputLimits(z.unknown().transform(parse), { maxArrayLength: 3 });
    const result = schema.safeParse(input);
    expect(result.success).toBe(false);
    expect(result.error.issues).toHaveLength(1);
    expect(parse).not.toHaveBeenCalled();
  });

  it('bounds object width, depth and total nodes, including cyclic non-JSON callers', () => {
    expect(findInputLimitIssue({ a: 1, b: 2 }, { maxObjectKeys: 1 })).toMatchObject({ path: [] });
    expect(findInputLimitIssue({ toString: { a: 1, b: 2, c: 3 } }, { maxObjectKeys: 2 }))
      .toMatchObject({ path: ['toString'] });
    expect(findInputLimitIssue({ a: { b: {} } }, { maxDepth: 1 })).toMatchObject({ path: ['a', 'b'] });
    expect(findInputLimitIssue([1, 2], { maxNodes: 2 })).toMatchObject({ path: [] });
    const cyclic = {}; cyclic.self = cyclic;
    expect(findInputLimitIssue(cyclic)).toBeTruthy();
    expect(findInputLimitIssue(JSON.parse('{"__proto__":{}}'))).toMatchObject({ path: ['__proto__'] });
  });

  it('retains ordinary schema transforms and rejects homework collections with one issue', () => {
    const schema = withInputLimits(z.object({ name: z.string().trim() }));
    expect(schema.parse({ name: ' 학생 ' })).toEqual({ name: '학생' });
    const result = HomeworkSubmitSchema.safeParse({ files: Array(11).fill({}) });
    expect(result.success).toBe(false);
    expect(result.error.issues).toHaveLength(1);
    expect(result.error.issues[0].path).toEqual(['files']);
  });

  it('bounds incoming game records before entry validation while retaining partial legacy records', () => {
    const result = IncomingGameDataSchema.safeParse({ ach: Array(101).fill({}) });
    expect(result.success).toBe(false);
    expect(result.error.issues).toHaveLength(1);
    expect(result.error.issues[0].path).toEqual(['ach']);
    const entries = Object.fromEntries(Array.from({ length: 4097 }, (_, index) => [`word-${index}`, []]));
    const words = IncomingGameDataSchema.safeParse({ words: entries });
    expect(words.success).toBe(false);
    expect(words.error.issues).toHaveLength(1);
    expect(words.error.issues[0].path).toEqual(['words']);
    const legacy = { best: { tone: { bestScore: 1 } }, tone: { 1: [0, 1] }, stg: { 'easy-1': 1 } };
    expect(GameDataSchema.parse(legacy)).toEqual(legacy);
    expect(IncomingGameDataSchema.parse(legacy)).toEqual(legacy);
  });
});
