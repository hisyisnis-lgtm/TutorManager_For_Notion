import { z } from 'zod';

// Request-byte limits do not bound validation work: tiny invalid elements can
// still create many nested issues. Inspect collection sizes before Zod parses
// children and stop at the first limit, with a bounded traversal of JSON input.
export function findInputLimitIssue(input, {
  maxDepth = 12, maxArrayLength = 256, maxObjectKeys = 256,
  maxNodes = 4096, fieldLimits = {},
} = {}) {
  const pending = [{ value: input, path: [], depth: 0 }];
  let nodes = 0;
  while (pending.length) {
    const { value, path, depth } = pending.pop();
    if (++nodes > maxNodes) return { path: [], message: '입력 항목이 너무 많습니다.' };
    if (!value || typeof value !== 'object') continue;
    if (depth > maxDepth) return { path, message: '입력 구조가 너무 깊습니다.' };
    const array = Array.isArray(value);
    const field = path.join('.');
    const limit = Object.hasOwn(fieldLimits, field) ? fieldLimits[field] : (array ? maxArrayLength : maxObjectKeys);
    const keys = array ? null : Object.keys(value);
    const length = array ? value.length : keys.length;
    if (length > limit) return { path, message: `입력 항목은 최대 ${limit}개까지 허용됩니다.` };
    for (let index = length - 1; index >= 0; index -= 1) {
      const key = array ? index : keys[index];
      if (!array && ['__proto__', 'prototype', 'constructor'].includes(key)) {
        return { path: [...path, key], message: '허용되지 않는 입력 항목입니다.' };
      }
      pending.push({ value: value[key], path: [...path, key], depth: depth + 1 });
    }
  }
  return null;
}

export function withInputLimits(schema, limits) {
  return z.unknown().superRefine((input, context) => {
    const issue = findInputLimitIssue(input, limits);
    if (issue) context.addIssue({ code: 'custom', ...issue });
  }).pipe(schema);
}
