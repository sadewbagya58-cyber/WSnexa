import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/ui/page-header';
import { requireRoutePermission, resolveDefaultWorkspaceRoute } from '@/server/tenant/guard';
import { AccessDenied } from '@/components/auth/access-denied';
import { can, resolveAuthorizationContext } from '@/server/auth';
import { SettingsSubNav } from '@/components/settings/settings-subnav';
import { resolveSettingsSubNavPermissions } from '@/server/navigation/settings-nav-permissions';
import { BusinessProfileEditor } from '@/components/business/business-profile-editor';

export default async function BusinessProfilePage() {
  const { allowed, context: tenantContext } = await requireRoutePermission('/dashboard/business');

  if (!allowed) {
    return <AccessDenied workspaceRoute={resolveDefaultWorkspaceRoute(tenantContext?.membership?.role)} />;
  }

  if (!tenantContext) {
    redirect('/login');
  }

  let authContext: Awaited<ReturnType<typeof resolveAuthorizationContext>> | null = null;
  try {
    authContext = await resolveAuthorizationContext();
  } catch {
    redirect('/login');
  }

  const [navPermissions, canManageSettings] = await Promise.all([
    resolveSettingsSubNavPermissions(
      authContext,
      tenantContext.activeBranch?.id,
      tenantContext.business.id
    ),
    authContext
      ? can({ context: authContext, permission: 'business.settings.manage' })
      : Promise.resolve(false),
  ]);

  const canEdit = Boolean(authContext?.isBusinessOwner || canManageSettings);

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <PageHeader
        title={tenantContext.business.name}
        description="Manage business identity, official logo, protected public slug, and regional settings."
        breadcrumbs={[
          { label: 'Dashboard', href: '/dashboard' },
          { label: 'Settings', href: '/dashboard/settings' },
          { label: 'Business Profile' },
        ]}
        backHref="/dashboard/settings"
      />

      <SettingsSubNav {...navPermissions} />

      <BusinessProfileEditor
        business={{
          id: tenantContext.business.id,
          name: tenantContext.business.name,
          slug: tenantContext.business.slug,
          logoUrl: tenantContext.business.logoUrl || null,
          businessType: tenantContext.business.businessType,
          defaultCurrency: tenantContext.business.defaultCurrency,
          countryCode: tenantContext.business.countryCode,
          timezone: tenantContext.business.timezone,
          status: tenantContext.business.status,
        }}
        canEdit={canEdit}
      />
    </div>
  );
}
