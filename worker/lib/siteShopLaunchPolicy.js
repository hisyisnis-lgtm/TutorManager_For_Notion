const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const shopLaunchRestricted = env => env.SITE_NICEPAY_REVIEW_ENABLED === 'true';
export function shopLaunchConfigured(env) {
  return typeof env.SITE_NICEPAY_REVIEW_MEMBER_ID === 'string' && UUID.test(env.SITE_NICEPAY_REVIEW_MEMBER_ID)
    && typeof env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG === 'string' && env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG.length <= 80
    && SLUG.test(env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG);
}
export function shopLaunchMemberIdAllowed(env, id) {
  const tester = env.SITE_NICEPAY_TEST_MEMBER_ID;
  return shopLaunchConfigured(env) && (id === env.SITE_NICEPAY_REVIEW_MEMBER_ID
    || typeof tester === 'string' && UUID.test(tester) && id === tester);
}
export function shopLaunchMember(env, member) {
  if (!shopLaunchRestricted(env) || member?.status !== 'active' || !shopLaunchMemberIdAllowed(env, member.id)) return false;
  // Only the dedicated reviewer can check out without a completed profile.
  // /session passes a database row, while shop routes pass the member DTO.
  const complete = member.profileComplete ?? !!(member.name && member.terms_accepted_at && member.privacy_accepted_at);
  return member.id === env.SITE_NICEPAY_REVIEW_MEMBER_ID || complete === true;
}
