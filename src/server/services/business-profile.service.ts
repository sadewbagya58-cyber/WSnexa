import { createAdminClient } from '@/lib/supabase/server';
import { isValidVenueSlug, normalizeVenueSlug } from '@/lib/validation/venue';
import { VenueMediaService } from './venue-media.service';

const ALLOWED_LOGO_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_LOGO_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export interface UploadBusinessLogoParams {
  userId: string;
  businessId: string;
  fileBuffer: Buffer;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
}

export interface BusinessIdentityActionResult {
  success: boolean;
  message: string;
  name?: string;
  slug?: string;
  oldSlug?: string | null;
  logoUrl?: string | null;
}

export class BusinessProfileService {
  /**
   * Verifies that the authenticated user belongs to the target business and
   * holds business_owner status or `business.settings.manage` permission.
   */
  private static async verifyBusinessManagementAccess(
    userId: string,
    businessId: string
  ): Promise<{ allowed: boolean; message?: string }> {
    const { can, resolveAuthorizationContext } = await import('@/server/auth');
    let authContext;
    try {
      authContext = await resolveAuthorizationContext({
        overrideUserId: userId,
        requestedBusinessId: businessId,
      });
    } catch {
      return {
        allowed: false,
        message: 'Forbidden: You are not authorized to manage this business profile.',
      };
    }

    if (!authContext || authContext.businessId !== businessId) {
      return {
        allowed: false,
        message: 'Forbidden: Tenant mismatch or inactive business membership.',
      };
    }

    const hasPerm =
      authContext.isBusinessOwner ||
      (await can({
        context: authContext,
        permission: 'business.settings.manage',
      }));

    if (!hasPerm) {
      return {
        allowed: false,
        message: 'Forbidden: Missing permission to edit Business Profile.',
      };
    }

    return { allowed: true };
  }

  /**
   * Validates and updates the Business Name on `businesses` (and syncs `venue_public_profiles.display_name` if present).
   * Never modifies `businesses.slug`.
   */
  static async updateBusinessName(
    userId: string,
    businessId: string,
    rawName: string
  ): Promise<BusinessIdentityActionResult> {
    const trimmedName = (rawName || '').trim();
    if (trimmedName.length < 1) {
      return { success: false, message: 'Business name is required.' };
    }
    if (trimmedName.length > 100) {
      return { success: false, message: 'Business name cannot exceed 100 characters.' };
    }

    const access = await this.verifyBusinessManagementAccess(userId, businessId);
    if (!access.allowed) {
      return { success: false, message: access.message || 'Forbidden.' };
    }

    const admin = createAdminClient();

    const { data: currentBiz, error: fetchErr } = await admin
      .from('businesses')
      .select('id, name, slug')
      .eq('id', businessId)
      .maybeSingle();

    if (fetchErr || !currentBiz) {
      return { success: false, message: 'Business record not found.' };
    }

    const nowIso = new Date().toISOString();

    const { data: updatedBiz, error: updateErr } = await admin
      .from('businesses')
      .update({ name: trimmedName, updated_at: nowIso })
      .eq('id', businessId)
      .select('id, name, slug')
      .single();

    if (updateErr || !updatedBiz) {
      return {
        success: false,
        message: updateErr?.message || 'Failed to update business name.',
      };
    }

    // Sync public venue profile display_name if a profile exists so brand identity remains consistent
    const { data: existingProfile } = await admin
      .from('venue_public_profiles')
      .select('id, slug')
      .eq('business_id', businessId)
      .maybeSingle();

    if (existingProfile) {
      await admin
        .from('venue_public_profiles')
        .update({ display_name: trimmedName, updated_at: nowIso })
        .eq('business_id', businessId);
    }

    try {
      const { AuditService } = await import('./audit.service');
      await AuditService.logAuditEvent({
        businessId,
        actorUserId: userId,
        action: 'business.profile.name_updated',
        entityType: 'business',
        entityId: businessId,
        oldValues: { name: currentBiz.name },
        newValues: { name: trimmedName },
      });
    } catch {
      // Non-blocking audit log
    }

    return {
      success: true,
      message: 'Business name updated successfully.',
      name: updatedBiz.name,
      slug: existingProfile?.slug || updatedBiz.slug,
    };
  }

  /**
   * Validates, uploads, and persists the Business Logo in Supabase Storage (`venue-media`),
   * syncing `businesses.logo_url` and `venue_public_profiles.logo_url` (if present).
   */
  static async uploadBusinessLogo({
    userId,
    businessId,
    fileBuffer,
    mimeType,
    fileSizeBytes,
  }: UploadBusinessLogoParams): Promise<BusinessIdentityActionResult> {
    const normalizedMime = (mimeType || '').toLowerCase();
    if (!ALLOWED_LOGO_MIME_TYPES.includes(normalizedMime)) {
      return {
        success: false,
        message: 'Invalid image format. Only JPG, PNG, and WEBP logos are supported.',
      };
    }

    if (fileSizeBytes <= 0 || fileBuffer.length <= 0) {
      return { success: false, message: 'Logo file is empty.' };
    }

    if (fileSizeBytes > MAX_LOGO_SIZE_BYTES) {
      return { success: false, message: 'Logo file size exceeds the 5 MB maximum limit.' };
    }

    const access = await this.verifyBusinessManagementAccess(userId, businessId);
    if (!access.allowed) {
      return { success: false, message: access.message || 'Forbidden.' };
    }

    const admin = createAdminClient();

    // Ensure storage bucket exists
    const { data: bucket } = await admin.storage.getBucket('venue-media');
    if (!bucket) {
      await admin.storage.createBucket('venue-media', {
        public: true,
        fileSizeLimit: 8388608,
        allowedMimeTypes: ALLOWED_LOGO_MIME_TYPES,
      });
    }

    const [{ data: existingBiz }, { data: existingProfile }] = await Promise.all([
      admin.from('businesses').select('id, slug, logo_url').eq('id', businessId).maybeSingle(),
      admin
        .from('venue_public_profiles')
        .select('id, slug, logo_url')
        .eq('business_id', businessId)
        .maybeSingle(),
    ]);

    if (!existingBiz) {
      return { success: false, message: 'Business record not found.' };
    }

    const oldUrls = new Set<string>(
      [existingBiz.logo_url, existingProfile?.logo_url].filter((u): u is string => Boolean(u))
    );

    const ext = normalizedMime === 'image/jpeg' ? 'jpg' : normalizedMime.split('/')[1] || 'png';
    const fileUuid = crypto.randomUUID();
    const storagePath = `businesses/${businessId}/business-profile/logo/${fileUuid}.${ext}`;

    const { error: uploadErr } = await admin.storage
      .from('venue-media')
      .upload(storagePath, fileBuffer, {
        contentType: normalizedMime,
        cacheControl: '3600',
        upsert: true,
      });

    if (uploadErr) {
      return {
        success: false,
        message: 'Failed to upload logo to storage. Please try again.',
      };
    }

    const { data: publicUrlData } = admin.storage.from('venue-media').getPublicUrl(storagePath);
    const publicUrl = publicUrlData.publicUrl;
    const nowIso = new Date().toISOString();

    const { error: bizUpdateErr } = await admin
      .from('businesses')
      .update({ logo_url: publicUrl, updated_at: nowIso })
      .eq('id', businessId);

    if (bizUpdateErr) {
      await admin.storage.from('venue-media').remove([storagePath]);
      return { success: false, message: 'Failed to save logo URL to business record.' };
    }

    if (existingProfile) {
      await admin
        .from('venue_public_profiles')
        .update({ logo_url: publicUrl, updated_at: nowIso })
        .eq('business_id', businessId);
    }

    // Delete replaced storage objects safely (scoped to this business's paths)
    for (const oldUrl of oldUrls) {
      if (oldUrl.includes(`/venue-media/businesses/${businessId}/`)) {
        await VenueMediaService.deleteStorageObjectByUrl(admin, oldUrl);
      }
    }

    try {
      const { AuditService } = await import('./audit.service');
      await AuditService.logAuditEvent({
        businessId,
        actorUserId: userId,
        action: 'business.profile.logo_updated',
        entityType: 'business',
        entityId: businessId,
        oldValues: { logo_url: existingBiz.logo_url },
        newValues: { logo_url: publicUrl },
      });
    } catch {
      // Non-blocking audit log
    }

    return {
      success: true,
      message: 'Business logo updated successfully.',
      logoUrl: publicUrl,
      slug: existingProfile?.slug || existingBiz.slug,
    };
  }

  /**
   * Removes the Business Logo from `businesses` (and syncs `venue_public_profiles.logo_url` if present),
   * deleting obsolete objects from storage.
   */
  static async removeBusinessLogo(
    userId: string,
    businessId: string
  ): Promise<BusinessIdentityActionResult> {
    const access = await this.verifyBusinessManagementAccess(userId, businessId);
    if (!access.allowed) {
      return { success: false, message: access.message || 'Forbidden.' };
    }

    const admin = createAdminClient();
    const [{ data: existingBiz }, { data: existingProfile }] = await Promise.all([
      admin.from('businesses').select('id, slug, logo_url').eq('id', businessId).maybeSingle(),
      admin
        .from('venue_public_profiles')
        .select('id, slug, logo_url')
        .eq('business_id', businessId)
        .maybeSingle(),
    ]);

    if (!existingBiz) {
      return { success: false, message: 'Business record not found.' };
    }

    const oldUrls = new Set<string>(
      [existingBiz.logo_url, existingProfile?.logo_url].filter((u): u is string => Boolean(u))
    );

    const nowIso = new Date().toISOString();

    const { error: bizErr } = await admin
      .from('businesses')
      .update({ logo_url: null, updated_at: nowIso })
      .eq('id', businessId);

    if (bizErr) {
      return { success: false, message: 'Failed to remove business logo.' };
    }

    if (existingProfile) {
      await admin
        .from('venue_public_profiles')
        .update({ logo_url: null, updated_at: nowIso })
        .eq('business_id', businessId);
    }

    for (const oldUrl of oldUrls) {
      if (oldUrl.includes(`/venue-media/businesses/${businessId}/`)) {
        await VenueMediaService.deleteStorageObjectByUrl(admin, oldUrl);
      }
    }

    try {
      const { AuditService } = await import('./audit.service');
      await AuditService.logAuditEvent({
        businessId,
        actorUserId: userId,
        action: 'business.profile.logo_removed',
        entityType: 'business',
        entityId: businessId,
        oldValues: { logo_url: existingBiz.logo_url },
        newValues: { logo_url: null },
      });
    } catch {
      // Non-blocking audit log
    }

    return {
      success: true,
      message: 'Business logo removed successfully.',
      logoUrl: null,
      slug: existingProfile?.slug || existingBiz.slug,
    };
  }

  /**
   * Separate protected workflow to update Business Slug with uniqueness checks across both
   * `businesses` and `venue_public_profiles`.
   */
  static async updateBusinessSlug(
    userId: string,
    businessId: string,
    rawSlug: string
  ): Promise<BusinessIdentityActionResult> {
    const normalizedSlug = normalizeVenueSlug(rawSlug || '');
    if (!isValidVenueSlug(normalizedSlug)) {
      return {
        success: false,
        message: 'Slug must be 2–120 characters and contain only lowercase letters, numbers, and single hyphens.',
      };
    }

    const access = await this.verifyBusinessManagementAccess(userId, businessId);
    if (!access.allowed) {
      return { success: false, message: access.message || 'Forbidden.' };
    }

    const admin = createAdminClient();

    const [{ data: currentBiz }, { data: existingProfile }, { data: conflictingBiz }, { data: conflictingProfile }] =
      await Promise.all([
        admin.from('businesses').select('id, slug').eq('id', businessId).maybeSingle(),
        admin
          .from('venue_public_profiles')
          .select('id, slug')
          .eq('business_id', businessId)
          .maybeSingle(),
        admin
          .from('businesses')
          .select('id')
          .eq('slug', normalizedSlug)
          .neq('id', businessId)
          .maybeSingle(),
        admin
          .from('venue_public_profiles')
          .select('id')
          .eq('slug', normalizedSlug)
          .neq('business_id', businessId)
          .maybeSingle(),
      ]);

    if (!currentBiz) {
      return { success: false, message: 'Business record not found.' };
    }

    if (conflictingBiz || conflictingProfile) {
      return {
        success: false,
        message: 'This business slug is already in use by another business. Please choose a different slug.',
      };
    }

    if (currentBiz.slug === normalizedSlug && (!existingProfile || existingProfile.slug === normalizedSlug)) {
      return {
        success: true,
        message: 'Business slug is unchanged.',
        slug: normalizedSlug,
        oldSlug: currentBiz.slug,
      };
    }

    const nowIso = new Date().toISOString();

    const { error: bizErr } = await admin
      .from('businesses')
      .update({ slug: normalizedSlug, updated_at: nowIso })
      .eq('id', businessId);

    if (bizErr) {
      if (bizErr.code === '23505') {
        return { success: false, message: 'This business slug is already in use.' };
      }
      return { success: false, message: bizErr.message || 'Failed to update business slug.' };
    }

    if (existingProfile) {
      await admin
        .from('venue_public_profiles')
        .update({ slug: normalizedSlug, updated_at: nowIso })
        .eq('business_id', businessId);
    }

    try {
      const { AuditService } = await import('./audit.service');
      await AuditService.logAuditEvent({
        businessId,
        actorUserId: userId,
        action: 'business.profile.slug_updated',
        entityType: 'business',
        entityId: businessId,
        oldValues: { slug: currentBiz.slug },
        newValues: { slug: normalizedSlug },
      });
    } catch {
      // Non-blocking audit log
    }

    return {
      success: true,
      message: 'Business slug updated successfully.',
      slug: normalizedSlug,
      oldSlug: currentBiz.slug,
    };
  }
}
