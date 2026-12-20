export type AdminPermission = 'access_admin' | 'review_landlords' | 'review_payouts' | 'view_payments' | 'view_documents' | 'reveal_ghana_card';

const ROLE_PERMISSIONS: Record<string, readonly AdminPermission[]> = {
  admin: ['access_admin', 'review_landlords', 'review_payouts', 'view_payments', 'view_documents', 'reveal_ghana_card'],
};

export const hasAdminPermission = (role: string | null | undefined, permission: AdminPermission): boolean =>
  !!role && (ROLE_PERMISSIONS[role] ?? []).includes(permission);
