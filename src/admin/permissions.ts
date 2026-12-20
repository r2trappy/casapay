export type AdminPermission = 'access_admin' | 'review_landlords' | 'review_payouts' | 'view_payments';

const ROLE_PERMISSIONS: Record<string, readonly AdminPermission[]> = {
  admin: ['access_admin', 'review_landlords', 'review_payouts', 'view_payments'],
};

export const hasAdminPermission = (role: string | null | undefined, permission: AdminPermission): boolean =>
  !!role && (ROLE_PERMISSIONS[role] ?? []).includes(permission);
