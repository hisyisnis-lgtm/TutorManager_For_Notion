import { authorizeSiteMember, siteJson } from './siteAuth.js';
import { shopLaunchConfigured, shopLaunchMember, shopLaunchRestricted } from './siteShopLaunchPolicy.js';
export { shopLaunchMember, shopLaunchRestricted } from './siteShopLaunchPolicy.js';

export function shopLaunchProductsAllowed(env, member, productIds) {
  return !shopLaunchRestricted(env) || shopLaunchMember(env, member) && Array.isArray(productIds)
    && productIds.length > 0 && productIds.every(id => id === env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG);
}
export const shopLaunchDenied = () => siteJson({ error: '상품 출시를 준비하고 있어요.', code: 'shop_launch_preparing' }, { status: 403 });
export async function authorizeShopMember(request, env, options = {}) {
  const access = await authorizeSiteMember(request, env, { ...options, allowIncomplete: shopLaunchRestricted(env) });
  if (access instanceof Response) return access;
  if (!access.member.profileComplete && !shopLaunchMember(env, access.member)) {
    return siteJson({ error: '회원 정보를 먼저 완성해주세요.', code: 'profile_incomplete' }, { status: 409 });
  }
  return access;
}
export function scopedShopEnvironment(env, member) {
  if (!shopLaunchRestricted(env)) return env;
  // The existing launch switch grants access only. All provider, stock, policy,
  // shipping, version and reservation checks still run in the normal shop flow.
  const scoped = Object.create(env);
  Object.defineProperty(scoped, 'SITE_SHOP_ENABLED', { value: shopLaunchMember(env, member)
    && env.SITE_SHOP_PAYMENT_PROVIDER === 'nicepay' && env.SITE_NICEPAY_MODE === 'live' ? 'true' : 'false' });
  return scoped;
}
export function shopLaunchOrderAllowed(env, row) {
  if (!shopLaunchRestricted(env)) return true;
  if (!shopLaunchConfigured(env) || row.member_id !== env.SITE_NICEPAY_REVIEW_MEMBER_ID
    || row.product_slug !== env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG || row.payment_provider !== 'nicepay') return false;
  try {
    const snapshot = JSON.parse(row.snapshot);
    return snapshot.purchaseType !== 'bundle' || Array.isArray(snapshot.items) && snapshot.items.length > 0
      && snapshot.items.every(item => item.productId === env.SITE_NICEPAY_REVIEW_PRODUCT_SLUG);
  } catch { return false; }
}
