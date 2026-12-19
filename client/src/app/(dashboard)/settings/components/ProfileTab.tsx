import React, { useEffect, useRef, useState } from 'react';
import { Camera, User } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/aicser-ui/avatar';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { FileButton } from '@/components/aicser-ui/file-button';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { useProfileStore } from '@/stores/useProfileStore';
import { ProfileForm, type ProfileFieldErrors, type ProfileFields } from './forms/ProfileForm';
import { useAuthStore as useAuth } from '@/stores/useAuthStore';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { usePermissions, Permission } from '@/hooks/usePermissions';
import type { TabComponentProps } from '../page';
import { friendlyError } from '@/utils/friendlyError';

const EMPTY_PROFILE: ProfileFields = {
  first_name: '',
  last_name: '',
  email: '',
  username: '',
  phone_number: '',
  company: '',
  location: '',
  bio: '',
  job_role: '',
  industry: '',
  company_size: '',
  data_experience: '',
  primary_use_case: '',
  data_frequency: '',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ProfileTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings');
  const { user } = useAuth();
  const { profile, updating, fetchProfile, updateProfile, uploadAvatar } = useProfileStore();

  const { currentOrganization } = useOrganizationStore();
  const { hasPermission, loading: permissionsLoading } = usePermissions({
    organizationId: currentOrganization?.id,
  });
  const companyManaged = Boolean(profile?.company_managed);
  const canEditOrganization = !permissionsLoading && hasPermission(Permission.ORG_EDIT);

  const [avatarUploading, setAvatarUploading] = useState(false);
  const [values, setValues] = useState<ProfileFields>(EMPTY_PROFILE);
  const [errors, setErrors] = useState<ProfileFieldErrors>({});
  // Until the profile response is copied in, untouched fields are '' rather than
  // "no value", so a save before that only sends fields that actually have text.
  const profileReady = useRef(false);

  // Always-editable form, Save always in the header - matches OrganizationTab's
  // editing experience rather than gating every field behind an Edit click first.
  // A user editing their own profile has no permission check to gate on (unlike
  // Organization's canEditOrg), so there's nothing here that a separate "view
  // mode" was ever protecting.
  const submitRef = useRef<() => void>(() => {});
  submitRef.current = () => {
    void handleSubmit(values);
  };

  useEffect(() => {
    if (!onSetAction) return;
    onSetAction(
      <AicserUi>
        <Button disabled={updating} onClick={() => submitRef.current()}>
          {updating ? <Spinner /> : null}
          {t('save_changes')}
        </Button>
      </AicserUi>,
    );
  }, [onSetAction, updating, t]);

  useEffect(() => {
    fetchProfile();
  }, [fetchProfile]);

  useEffect(() => {
    if (profile) {
      profileReady.current = true;
      setValues({
        first_name: profile.first_name || '',
        last_name: profile.last_name || '',
        email: profile.email || user?.email || '',
        username: profile.username || '',
        phone_number: profile.phone_number || '',
        company: (companyManaged && currentOrganization?.name) || profile.company || '',
        location: profile.location || '',
        bio: profile.bio || '',
        job_role: profile.job_role || '',
        industry: profile.industry || '',
        company_size: profile.company_size || '',
        data_experience: profile.data_experience || '',
        primary_use_case: profile.primary_use_case || '',
        data_frequency: profile.data_frequency || '',
      });
    } else if (user) {
      setValues((current) => ({ ...current, email: user.email || '' }));
    }
  }, [profile, user, companyManaged, currentOrganization?.name]);

  const handleSubmit = async (current: ProfileFields) => {
    const next: ProfileFieldErrors = {};
    if (!current.first_name) next.first_name = t('profile_first_name_required');
    if (!current.email) next.email = t('profile_email_required');
    else if (!EMAIL_RE.test(current.email)) next.email = t('profile_email_invalid');
    setErrors(next);
    if (next.first_name || next.email) return;

    const { company, ...rest } = current;
    const fields = companyManaged ? rest : { ...rest, company };
    const payload = profileReady.current
      ? fields
      : (Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== '')) as typeof fields);
    try {
      const success = await updateProfile(payload);
      if (success) {
        notify.success(t('profile_update_success'));
      } else {
        notify.error(t('profile_update_failed'));
      }
    } catch (error: unknown) {
      notify.error(friendlyError(error, t('profile_update_failed')));
    }
  };

  const displayName = [profile?.first_name, profile?.last_name].filter(Boolean).join(' ') || user?.email || '';
  const initial = displayName.trim().charAt(0).toUpperCase();

  const onChange = (patch: Partial<ProfileFields>) => {
    setValues((current) => ({ ...current, ...patch }));
    setErrors((current) => {
      const cleared = { ...current };
      if ('first_name' in patch) delete cleared.first_name;
      if ('email' in patch) delete cleared.email;
      return cleared;
    });
  };

  return (
    <AicserUi>
      <Card className="w-full">
        <CardContent className="flex flex-col gap-6">
          {/* Avatar header — same pattern as OrganizationTab logo section */}
          <div className="flex items-center gap-4 border-b border-border pb-5">
            <div className="relative shrink-0">
              {/* Always visible, not gated behind Edit Profile — a user can always change
                  their own avatar; OrganizationTab's logo upload (the pattern this mirrors)
                  only gates on edit *permission*, never on whether the form happens to be
                  in edit mode. The whole avatar sits inside the file button (not just the
                  camera badge) so clicking the photo itself opens the file picker. */}
              <FileButton
                variant="ghost"
                aria-label={t('profile_change_avatar')}
                accept="image/jpeg,image/png,image/gif,image/webp"
                className="relative h-auto w-auto overflow-visible rounded-full border-0 bg-transparent p-0"
                onFiles={(files) => {
                  const file = files[0];
                  if (!file) return;
                  setAvatarUploading(true);
                  void uploadAvatar(file)
                    .then((url) => {
                      if (url) notify.success(t('profile_avatar_updated'));
                      else notify.error(t('profile_avatar_upload_failed'));
                    })
                    .finally(() => setAvatarUploading(false));
                }}
              >
                <span className="relative block">
                  <Avatar className="h-16 w-16 border-2 border-border">
                    {profile?.avatar_url ? <AvatarImage src={profile.avatar_url} alt="" /> : null}
                    <AvatarFallback>
                      {initial ? initial : <User className="size-4" />}
                    </AvatarFallback>
                  </Avatar>
                  {avatarUploading ? (
                    <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40">
                      <Spinner className="text-white" />
                    </span>
                  ) : null}
                  <span className="absolute bottom-0 right-0 flex size-6 items-center justify-center rounded-full border-2 border-border bg-primary text-primary-foreground">
                    <Camera className="size-4" />
                  </span>
                </span>
              </FileButton>
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold leading-snug">{displayName || t('profile_edit')}</div>
              <p className="truncate text-xs text-muted-foreground">{profile?.email || user?.email || ''}</p>
            </div>
          </div>

          {/* Profile form - always editable, matches OrganizationTab (disabled only while saving) */}
          <ProfileForm
            values={values}
            onChange={onChange}
            errors={errors}
            disabled={updating}
            companyManaged={companyManaged}
            canEditOrganization={canEditOrganization}
          />
        </CardContent>
      </Card>
    </AicserUi>
  );
};
