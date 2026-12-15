'use server';

import { revalidatePath } from 'next/cache';
import { getCurrentUser, resolveActiveBusinessContext } from '@/server/tenant/resolver';
import {
  BusinessIdentityActionResult,
  BusinessProfileService,
} from '@/server/services/business-profile.service';

function revalidateBrandSurfacePaths(slug?: string | null, oldSlug?: string | null) {
  revalidatePath('/dashboard', 'layout');
  revalidatePath('/dashboard/business');
  revalidatePath('/dashboard/venue-profile');
  revalidatePath('/dashboard/cashier');
  revalidatePath('/dashboard/tables/qr');
  revalidatePath('/explore');
  revalidatePath('/customer', 'layout');
  revalidatePath('/m/[token]', 'page');

  if (slug) {
    revalidatePath(`/venues/${slug}`);
    revalidatePath(`/venues/${slug}/menu`);
    revalidatePath(`/venues/${slug}/reserve`);
  }
  if (oldSlug && oldSlug !== slug) {
    revalidatePath(`/venues/${oldSlug}`);
    revalidatePath(`/venues/${oldSlug}/menu`);
    revalidatePath(`/venues/${oldSlug}/reserve`);
  }
}

export async function updateBusinessNameAction(
  name: string
): Promise<BusinessIdentityActionResult> {
  const [user, context] = await Promise.all([
    getCurrentUser(),
    resolveActiveBusinessContext(),
  ]);

  if (!user || !context?.business) {
    return { success: false, message: 'Unauthorized. Active business session required.' };
  }

  const res = await BusinessProfileService.updateBusinessName(
    user.id,
    context.business.id,
    name
  );

  if (res.success) {
    revalidateBrandSurfacePaths(res.slug || context.business.slug);
  }

  return res;
}

export async function uploadBusinessLogoAction(
  formData: FormData
): Promise<BusinessIdentityActionResult> {
  const [user, context] = await Promise.all([
    getCurrentUser(),
    resolveActiveBusinessContext(),
  ]);

  if (!user || !context?.business) {
    return { success: false, message: 'Unauthorized. Active business session required.' };
  }

  const file = formData.get('file') as File | null;
  if (!file) {
    return { success: false, message: 'Please select a logo image file to upload.' };
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  const res = await BusinessProfileService.uploadBusinessLogo({
    userId: user.id,
    businessId: context.business.id,
    fileBuffer: buffer,
    fileName: file.name,
    mimeType: file.type,
    fileSizeBytes: file.size,
  });

  if (res.success) {
    revalidateBrandSurfacePaths(res.slug || context.business.slug);
  }

  return res;
}

export async function removeBusinessLogoAction(): Promise<BusinessIdentityActionResult> {
  const [user, context] = await Promise.all([
    getCurrentUser(),
    resolveActiveBusinessContext(),
  ]);

  if (!user || !context?.business) {
    return { success: false, message: 'Unauthorized. Active business session required.' };
  }

  const res = await BusinessProfileService.removeBusinessLogo(
    user.id,
    context.business.id
  );

  if (res.success) {
    revalidateBrandSurfacePaths(res.slug || context.business.slug);
  }

  return res;
}

export async function updateBusinessSlugAction(
  slug: string
): Promise<BusinessIdentityActionResult> {
  const [user, context] = await Promise.all([
    getCurrentUser(),
    resolveActiveBusinessContext(),
  ]);

  if (!user || !context?.business) {
    return { success: false, message: 'Unauthorized. Active business session required.' };
  }

  const res = await BusinessProfileService.updateBusinessSlug(
    user.id,
    context.business.id,
    slug
  );

  if (res.success) {
    revalidateBrandSurfacePaths(res.slug || context.business.slug, res.oldSlug);
  }

  return res;
}
