import { describe, expect, it, vi } from 'vitest';
import { studentHomeworkNotification } from '../lib/studentAppNotifications.js';

const ID = '11111111-1111-4111-8111-111111111111';
const input = { studentId: ID, token: 'ABCDEF123456', kind: 'assign' };
function config(rows = []) {
  const all = vi.fn(async () => ({ results: rows }));
  const bind = vi.fn(() => ({ all }));
  return { SITE_LEGACY_STUDENT_APP_ENABLED: 'true', SITE_LEGACY_STUDENT_APP_ORIGIN: 'https://tiantian-chinese.pages.dev',
    KAKAO_TPL_HW_ASSIGN: 'old-assign', KAKAO_TPL_HW_FEEDBACK: 'old-feedback',
    KAKAO_TPL_HW_ASSIGN_MEMBER: 'new-assign', KAKAO_TPL_HW_FEEDBACK_MEMBER: 'new-feedback',
    GAME_DB: { prepare: vi.fn(() => ({ bind })) } };
}
const linked = { verified_by: 'teacher', verified_at: '2026-10-15T00:00:00Z', status: 'active', name: '합성',
  terms_accepted_at: '2026-10-15', privacy_accepted_at: '2026-10-15' };
describe('approved homework templates shared by every student entry method', () => {
  const cases = ['assign', 'feedback'].flatMap(kind => [false, true].flatMap(isLinked => ['true', 'false', undefined].flatMap(flag => [false, true]
    .map(hasMemberTemplates => ({ kind, isLinked, flag, hasMemberTemplates })))));
  it.each(cases)('uses the approved template: %j', async ({ kind, isLinked, flag, hasMemberTemplates }) => {
    const env = config(isLinked ? [linked] : []);
    if (flag === undefined) delete env.SITE_LEGACY_STUDENT_APP_ENABLED;
    else env.SITE_LEGACY_STUDENT_APP_ENABLED = flag;
    if (!hasMemberTemplates) { delete env.KAKAO_TPL_HW_ASSIGN_MEMBER; delete env.KAKAO_TPL_HW_FEEDBACK_MEMBER; }
    expect(await studentHomeworkNotification(env, { ...input, kind })).toEqual({ templateId: `old-${kind}`, variables: { '#{token}': input.token } });
    expect(env.GAME_DB.prepare).not.toHaveBeenCalled();
  });
  it.each([undefined, 'https://example.invalid', 'http://tiantian-chinese.pages.dev', 'https://tiantian-chinese.pages.dev/path'])('does not use origin setting %s to change the approved fixed button', async origin => {
    const env = config([linked]); env.SITE_LEGACY_STUDENT_APP_ORIGIN = origin; env.SITE_ORIGIN = 'https://example.invalid';
    expect(await studentHomeworkNotification(env, input)).toEqual({ templateId: 'old-assign', variables: { '#{token}': input.token } });
  });
  it.each([undefined, null, '', 'abcdef123456', 'ABCDEF12345', 'ABCDEF1234567', 'ABCDE/123456', 123456789012])('rejects invalid or missing token %j for both templates', async token => {
    for (const kind of ['assign', 'feedback']) await expect(studentHomeworkNotification(config([linked]), { ...input, token, kind })).rejects.toThrow('student_notice_token_unavailable');
  });
  it.each(['assign', 'feedback'])('rejects missing or empty approved %s ID even when a MEMBER ID exists', async kind => {
    const key = kind === 'assign' ? 'KAKAO_TPL_HW_ASSIGN' : 'KAKAO_TPL_HW_FEEDBACK';
    for (const value of [undefined, null, '', '   ', 123]) {
      const env = config([linked]); env[key] = value;
      await expect(studentHomeworkNotification(env, { ...input, kind })).rejects.toThrow('student_notice_template_unavailable');
      expect(env.GAME_DB.prepare).not.toHaveBeenCalled();
    }
  });
  it('needs only the selected approved ID, without D1, member settings or studentId', async () => {
    expect(await studentHomeworkNotification({ KAKAO_TPL_HW_FEEDBACK: 'old-feedback' }, { token: input.token, kind: 'feedback' }))
      .toEqual({ templateId: 'old-feedback', variables: { '#{token}': input.token } });
  });
  it('does not query an unavailable member database', async () => {
    const env = config(); env.GAME_DB.prepare.mockImplementation(() => { throw new Error('unavailable'); });
    expect(await studentHomeworkNotification(env, input)).toEqual({ templateId: 'old-assign', variables: { '#{token}': input.token } });
    expect(env.GAME_DB.prepare).not.toHaveBeenCalled();
  });
  it('rejects an unsupported notification kind', async () => {
    await expect(studentHomeworkNotification(config(), { ...input, kind: 'other' })).rejects.toThrow('invalid_homework_notice');
  });
});
