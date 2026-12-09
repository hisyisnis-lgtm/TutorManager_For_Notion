import { readFileSync } from 'node:fs';
import { signTypedToken } from '../../lib/auth.js';
import { studentCredentialIdentity, studentProofFacts } from '../../lib/studentSessionTransfer.js';

export const SYNTHETIC_STUDENT_PHONE = '01000000000';

// Explicit grants for synthetic, isolated test students only. Adding a fixture
// student, VIP or member link does not make production grant logic automatic.
export function allowSyntheticStudentApps(local, studentIds, { bearerProofs = true } = {}) {
  const migrations = ['0011_student_app_access.sql'];
  if (bearerProofs) migrations.push('0037_student_app_guest_auth.sql', '0041_student_session_transfer.sql', '0045_student_legacy_proof_identity.sql');
  for (const name of migrations) local.sqlite.exec(readFileSync(new URL(`../../migrations/${name}`, import.meta.url), 'utf8'));
  for (const value of studentIds) {
    const studentId = value.replaceAll('-', '').toLowerCase();
    local.sqlite.prepare(`INSERT INTO student_app_access(student_id,allowed,revision,granted_at,granted_by,source_batch,last_operation_id)
      VALUES(?1,1,1,'2026-10-07T00:00:00.000Z','synthetic-test-fixture','synthetic-existing-test',?2)`)
      .run(studentId, `synthetic-fixture:${studentId}`);
  }
}

export async function syntheticStudentSession(env, studentId, phone, code, { revision = 1, ttl = 600 } = {}) {
  const facts = await studentProofFacts(env, studentId, phone, code, revision);
  return signTypedToken(env.JWT_SECRET, 'student', `personal:${code}`, ttl, {
    studentIdentity: studentCredentialIdentity(facts), sid: crypto.randomUUID(),
  });
}
