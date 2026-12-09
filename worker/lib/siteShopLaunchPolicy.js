const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const shopLaunchRestricted = env => env.SITE_NICEPAY_REVIEW_ENABLED === 'true';
export function shopLaunchConfigured(env) {
  return typeof env.SITE_NICEPAY_REVIEW_MEMBER_ID === 'string' && UUID.test(env.SITE_NICEPAY_REVIEW_MEMBER_ID)
    && typeof env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG === 'string' && env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG.length <= 80
    && SLUG.test(env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG);
}
export function shopLaunchMember(env, member) {
  return shopLaunchRestricted(env) && shopLaunchConfigured(env) && member?.status === 'active'
    && member.id === env.SITE_NICEPAY_REVIEW_MEMBER_ID;
}
