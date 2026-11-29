import { StudentTokenSchema } from './schemas.js';

// Both student entry methods use the already approved homework templates.
// Their button origin is fixed in Solapi; only the validated code is variable.
// Member links and legacy rollout settings do not select a different template.
export async function studentHomeworkNotification(env, { token, kind }) {
  if (!['assign', 'feedback'].includes(kind)) throw new Error('invalid_homework_notice');
  if (!StudentTokenSchema.safeParse(token).success) throw new Error('student_notice_token_unavailable');
  const templateId = kind === 'assign' ? env.KAKAO_TPL_HW_ASSIGN : env.KAKAO_TPL_HW_FEEDBACK;
  if (typeof templateId !== 'string' || !templateId.trim()) throw new Error('student_notice_template_unavailable');
  return { templateId, variables: { '#{token}': token } };
}
