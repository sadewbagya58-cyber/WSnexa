'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  updateBusinessNameAction,
  uploadBusinessLogoAction,
  removeBusinessLogoAction,
  updateBusinessSlugAction,
} from '@/server/actions/business-profile';
import { normalizeVenueSlug, isValidVenueSlug } from '@/lib/validation/venue';

const ALLOWED_LOGO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_LOGO_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

interface BusinessProfileEditorProps {
  business: {
    id: string;
    name: string;
    slug: string;
    logoUrl: string | null;
    businessType: string;
    defaultCurrency: string;
    countryCode: string;
    timezone: string;
    status: string;
  };
  canEdit: boolean;
}

export const BusinessProfileEditor: React.FC<BusinessProfileEditorProps> = ({
  business,
  canEdit,
}) => {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Business Name state
  const [businessName, setBusinessName] = useState(business.name);
  const [savedName, setSavedName] = useState(business.name);
  const [nameSaving, setNameSaving] = useState(false);
  const [nameFeedback, setNameFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Business Logo state
  const [currentLogoUrl, setCurrentLogoUrl] = useState<string | null>(business.logoUrl);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [logoBusy, setLogoBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [logoFeedback, setLogoFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Protected Slug state
  const [savedSlug, setSavedSlug] = useState(business.slug);
  const [slugModalOpen, setSlugModalOpen] = useState(false);
  const [slugDraft, setSlugDraft] = useState(business.slug);
  const [slugConfirmed, setSlugConfirmed] = useState(false);
  const [slugSaving, setSlugSaving] = useState(false);
  const [slugFeedback, setSlugFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Clean up object URLs on change/unmount
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const initials =
    (savedName || 'B')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('') || 'WS';

  const clearPendingFile = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPendingFile(null);
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSelectFile = (file: File) => {
    setLogoFeedback(null);

    if (!ALLOWED_LOGO_TYPES.includes(file.type.toLowerCase())) {
      setLogoFeedback({
        ok: false,
        text: 'Unsupported file format. Please select a PNG, JPG, or WEBP image.',
      });
      return;
    }

    if (file.size <= 0) {
      setLogoFeedback({ ok: false, text: 'Selected image file is empty.' });
      return;
    }

    if (file.size > MAX_LOGO_SIZE_BYTES) {
      setLogoFeedback({ ok: false, text: 'Logo file size must not exceed 5 MB.' });
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const objectUrl = URL.createObjectURL(file);
    setPendingFile(file);
    setPreviewUrl(objectUrl);
  };

  const handleSaveLogo = async () => {
    if (!canEdit || !pendingFile || logoBusy) return;

    setLogoBusy(true);
    setLogoFeedback(null);

    const formData = new FormData();
    formData.append('file', pendingFile);

    try {
      const res = await uploadBusinessLogoAction(formData);
      if (res.success && res.logoUrl) {
        setCurrentLogoUrl(res.logoUrl);
        clearPendingFile();
        setLogoFeedback({ ok: true, text: res.message });
        router.refresh();
      } else {
        setLogoFeedback({ ok: false, text: res.message || 'Failed to upload business logo.' });
      }
    } catch {
      setLogoFeedback({ ok: false, text: 'Unexpected error while uploading logo.' });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleRemoveLogo = async () => {
    if (!canEdit || !currentLogoUrl || logoBusy) return;

    setLogoBusy(true);
    setLogoFeedback(null);

    try {
      const res = await removeBusinessLogoAction();
      if (res.success) {
        setCurrentLogoUrl(null);
        clearPendingFile();
        setLogoFeedback({ ok: true, text: res.message });
        router.refresh();
      } else {
        setLogoFeedback({ ok: false, text: res.message || 'Failed to remove business logo.' });
      }
    } catch {
      setLogoFeedback({ ok: false, text: 'Unexpected error while removing logo.' });
    } finally {
      setLogoBusy(false);
    }
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || nameSaving) return;

    const trimmed = businessName.trim();
    if (!trimmed) {
      setNameFeedback({ ok: false, text: 'Business name cannot be empty.' });
      return;
    }
    if (trimmed.length > 100) {
      setNameFeedback({ ok: false, text: 'Business name cannot exceed 100 characters.' });
      return;
    }

    setNameSaving(true);
    setNameFeedback(null);

    try {
      const res = await updateBusinessNameAction(trimmed);
      if (res.success) {
        setSavedName(res.name || trimmed);
        setBusinessName(res.name || trimmed);
        setNameFeedback({ ok: true, text: res.message });
        router.refresh();
      } else {
        setNameFeedback({ ok: false, text: res.message || 'Failed to update business name.' });
      }
    } catch {
      setNameFeedback({ ok: false, text: 'Unexpected error while updating business name.' });
    } finally {
      setNameSaving(false);
    }
  };

  const openSlugEditor = () => {
    setSlugDraft(savedSlug);
    setSlugConfirmed(false);
    setSlugFeedback(null);
    setSlugModalOpen(true);
  };

  const handleSaveSlug = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || slugSaving || !slugConfirmed) return;

    const normalized = normalizeVenueSlug(slugDraft);
    if (!isValidVenueSlug(normalized)) {
      setSlugFeedback({
        ok: false,
        text: 'Slug must be 2–120 characters using lowercase letters, numbers, and single hyphens.',
      });
      return;
    }

    setSlugSaving(true);
    setSlugFeedback(null);

    try {
      const res = await updateBusinessSlugAction(normalized);
      if (res.success && res.slug) {
        setSavedSlug(res.slug);
        setSlugModalOpen(false);
        router.refresh();
      } else {
        setSlugFeedback({ ok: false, text: res.message || 'Failed to update business slug.' });
      }
    } catch {
      setSlugFeedback({ ok: false, text: 'Unexpected error while updating business slug.' });
    } finally {
      setSlugSaving(false);
    }
  };

  const displayLogoSrc = previewUrl || currentLogoUrl;

  return (
    <div className="space-y-6">
      {!canEdit && (
        <div className="rounded-2xl border border-zinc-200 bg-zinc-50 px-4 py-3 text-xs font-medium text-zinc-600">
          You have read-only access to the Business Profile. Contact the Business Owner to update business name, logo, or slug.
        </div>
      )}

      {/* Business Identity & Logo Card */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Business Logo Management */}
        <Card className="p-6 lg:col-span-5 space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-zinc-950">Business Logo</h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Displayed across Dashboard headers, A4 invoices, QR menus, and public pages.
              </p>
            </div>
            {previewUrl && (
              <Badge variant="warning" className="shrink-0 text-[10px] font-bold">
                Preview Unsaved
              </Badge>
            )}
          </div>

          {logoFeedback && (
            <div
              role="status"
              className={`rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                logoFeedback.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-rose-200 bg-rose-50 text-rose-900'
              }`}
            >
              {logoFeedback.ok ? '✓ ' : '⚠️ '}
              {logoFeedback.text}
            </div>
          )}

          {/* Hidden File Input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label="Choose business logo image"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) handleSelectFile(file);
            }}
          />

          {/* Dropzone & Preview */}
          <div
            onDragEnter={(e) => {
              e.preventDefault();
              if (canEdit) setDragActive(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (canEdit) setDragActive(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setDragActive(false);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              if (canEdit && e.dataTransfer.files?.[0]) {
                handleSelectFile(e.dataTransfer.files[0]);
              }
            }}
            className={`rounded-2xl border-2 border-dashed p-5 flex flex-col items-center text-center space-y-4 transition-colors ${
              dragActive
                ? 'border-zinc-950 bg-zinc-100'
                : 'border-zinc-200 bg-zinc-50/60'
            }`}
          >
            {/* Logo Frame or Fallback */}
            <div className="h-28 w-28 rounded-2xl border border-zinc-200 bg-white shadow-xs overflow-hidden flex items-center justify-center">
              {displayLogoSrc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={displayLogoSrc}
                  alt={`${savedName} Logo`}
                  className="h-full w-full object-contain p-1.5"
                />
              ) : (
                <div className="flex flex-col items-center justify-center text-zinc-400">
                  <span className="text-xl font-black text-zinc-700 tracking-wider">{initials}</span>
                  <span className="text-[10px] font-semibold uppercase mt-0.5">No Logo</span>
                </div>
              )}
            </div>

            {pendingFile && (
              <div className="text-[11px] text-zinc-600 font-medium">
                Selected: <span className="font-bold text-zinc-900">{pendingFile.name}</span> (
                {(pendingFile.size / 1024).toFixed(0)} KB)
              </div>
            )}

            {canEdit && (
              <div className="w-full space-y-2">
                {pendingFile ? (
                  <div className="flex flex-wrap gap-2 justify-center">
                    <Button
                      type="button"
                      size="sm"
                      disabled={logoBusy}
                      aria-busy={logoBusy}
                      onClick={handleSaveLogo}
                      className="text-xs font-bold min-h-[38px]"
                    >
                      {logoBusy ? 'Uploading Logo...' : 'Save Logo'}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={logoBusy}
                      onClick={clearPendingFile}
                      className="text-xs font-semibold min-h-[38px]"
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-2 justify-center">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={logoBusy}
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-bold bg-white min-h-[38px]"
                    >
                      {currentLogoUrl ? 'Replace Logo' : 'Upload Logo'}
                    </Button>
                    {currentLogoUrl && (
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={logoBusy}
                        onClick={handleRemoveLogo}
                        className="text-xs font-bold min-h-[38px]"
                      >
                        {logoBusy ? 'Removing...' : 'Remove Logo'}
                      </Button>
                    )}
                  </div>
                )}

                <p className="text-[11px] text-zinc-500">
                  PNG, JPG, or WEBP • Max 5 MB
                </p>
              </div>
            )}
          </div>
        </Card>

        {/* Right: Business Name & Core Identity */}
        <Card className="p-6 lg:col-span-7 space-y-6">
          <div>
            <h2 className="text-base font-bold text-zinc-950">Business Identity &amp; Settings</h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Update your official business name and review regional settings.
            </p>
          </div>

          <form onSubmit={handleSaveName} className="space-y-3">
            <div>
              <label
                htmlFor="business-name-input"
                className="block text-xs font-bold text-zinc-700 mb-1.5"
              >
                Business Name *
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="business-name-input"
                  type="text"
                  required
                  maxLength={100}
                  disabled={!canEdit || nameSaving}
                  value={businessName}
                  onChange={(e) => {
                    setBusinessName(e.target.value);
                    setNameFeedback(null);
                  }}
                  placeholder="Enter business name"
                  className="flex-1 rounded-xl border border-zinc-300 px-3 py-2 text-sm font-semibold text-zinc-950 bg-white focus:border-zinc-950 focus:outline-none disabled:bg-zinc-100 disabled:text-zinc-600"
                />
                {canEdit && (
                  <Button
                    type="submit"
                    disabled={nameSaving || businessName.trim().length === 0}
                    aria-busy={nameSaving}
                    className="shrink-0 font-bold text-xs min-h-[40px] px-5"
                  >
                    {nameSaving ? 'Saving...' : 'Save Name'}
                  </Button>
                )}
              </div>
              <p className="text-[11px] text-zinc-500 mt-1">
                Updating the Business Name updates dashboards, receipts, invoices, and public branding without altering your Business Slug.
              </p>
            </div>

            {nameFeedback && (
              <div
                role="status"
                className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                  nameFeedback.ok
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-rose-200 bg-rose-50 text-rose-900'
                }`}
              >
                {nameFeedback.ok ? '✓ ' : '⚠️ '}
                {nameFeedback.text}
              </div>
            )}
          </form>

          {/* Preserved Business Metadata */}
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-zinc-100 pt-5 text-xs">
            <div>
              <dt className="font-medium text-zinc-500">Business Type</dt>
              <dd className="font-semibold text-zinc-900 capitalize mt-0.5">
                {business.businessType.replace(/_/g, ' ')}
              </dd>
            </div>
            <div>
              <dt className="font-medium text-zinc-500">Currency &amp; Country</dt>
              <dd className="font-semibold text-zinc-900 mt-0.5">
                {business.defaultCurrency} ({business.countryCode})
              </dd>
            </div>
            <div>
              <dt className="font-medium text-zinc-500">Timezone</dt>
              <dd className="font-semibold text-zinc-900 mt-0.5">{business.timezone}</dd>
            </div>
            <div>
              <dt className="font-medium text-zinc-500">Status</dt>
              <dd className="mt-0.5">
                <Badge variant={business.status === 'active' ? 'success' : 'neutral'}>
                  {business.status}
                </Badge>
              </dd>
            </div>
          </dl>

          {/* Separate Protected Business Slug Section */}
          <div className="border-t border-zinc-100 pt-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-bold text-zinc-700">Business Slug (Protected Public Identifier)</div>
              <div className="font-mono text-xs text-zinc-900 break-all">
                /venues/{savedSlug}
              </div>
              <p className="text-[11px] text-zinc-500">
                QR ordering codes (<code className="font-mono">/m/...</code>) use secure tokens and stay active even if the slug changes.
              </p>
            </div>
            {canEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={openSlugEditor}
                className="shrink-0 text-xs font-bold min-h-[38px]"
              >
                Edit Slug
              </Button>
            )}
          </div>
        </Card>
      </div>

      {/* Protected Slug Confirmation Modal */}
      {slugModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Business Slug"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs"
        >
          <form
            onSubmit={handleSaveSlug}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-zinc-200 space-y-4"
          >
            <div className="flex items-start justify-between gap-2 border-b border-zinc-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-zinc-950">Change Business Slug</h3>
                <p className="text-xs text-zinc-500">Protected URL identifier workflow</p>
              </div>
              <button
                type="button"
                aria-label="Close slug modal"
                onClick={() => setSlugModalOpen(false)}
                className="text-zinc-400 hover:text-zinc-700 font-bold px-2 py-1"
              >
                ✕
              </button>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-950 space-y-1">
              <p className="font-bold">⚠️ Public URL Impact Notice</p>
              <p>
                Changing your slug changes your public venue URL from{' '}
                <code className="font-mono font-bold">/venues/{savedSlug}</code> to{' '}
                <code className="font-mono font-bold">/venues/{normalizeVenueSlug(slugDraft) || '...'}</code>.
                Previously shared public profile links using the old slug will no longer match.
              </p>
              <p>
                Printed table and branch QR menus (<code className="font-mono">/m/...</code>) will continue working normally.
              </p>
            </div>

            <div>
              <label htmlFor="business-slug-input" className="block text-xs font-bold text-zinc-700 mb-1">
                New Business Slug *
              </label>
              <input
                id="business-slug-input"
                type="text"
                required
                maxLength={120}
                value={slugDraft}
                onChange={(e) => {
                  setSlugDraft(e.target.value.toLowerCase().replace(/\s+/g, '-'));
                  setSlugFeedback(null);
                }}
                className="w-full rounded-xl border border-zinc-300 px-3 py-2 text-xs font-mono font-semibold text-zinc-950 focus:border-zinc-950 focus:outline-none"
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                Normalized preview: <code className="font-mono">/venues/{normalizeVenueSlug(slugDraft) || 'invalid'}</code>
              </p>
            </div>

            <label className="flex items-start gap-2 text-xs text-zinc-800 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={slugConfirmed}
                onChange={(e) => setSlugConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-zinc-300 accent-zinc-950"
              />
              <span>
                I understand that existing <code className="font-mono">/venues/{savedSlug}</code> links will change and want to update the slug.
              </span>
            </label>

            {slugFeedback && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-900">
                ⚠️ {slugFeedback.text}
              </div>
            )}

            <div className="flex gap-2 pt-2 border-t border-zinc-100">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => setSlugModalOpen(false)}
                disabled={slugSaving}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                className="flex-1 font-bold"
                disabled={!slugConfirmed || slugSaving}
                aria-busy={slugSaving}
              >
                {slugSaving ? 'Updating...' : 'Confirm & Update Slug'}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
