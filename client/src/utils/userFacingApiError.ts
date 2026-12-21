import { ApiError } from '@/utils/api';

type Translate = (key: string, values?: Record<string, string | number | Date>) => string;

/** Heuristic: block strings that look like SQL, stacks, or internal traces from user copy. */
function looksInternal(msg: string): boolean {
  const s = msg.slice(0, 500);
  if (s.length > 280) return true;
  return /traceback|File "|at \w+\.|SELECT |INSERT |UPDATE |DELETE FROM|asyncpg|sqlalchemy|Internal Server|ECONNREFUSED|Connection refused/i.test(
    s
  );
}

function detailMessage(detail: unknown): string {
  if (typeof detail === 'string') {
    return looksInternal(detail) ? '' : detail.trim();
  }
  if (detail && typeof detail === 'object') {
    const o = detail as Record<string, unknown>;
    const msg = o.message ?? o.reason ?? o.error;
    if (typeof msg === 'string' && !looksInternal(msg)) {
      return msg.trim().slice(0, 240);
    }
    if (o.code === 'policy_denied' && typeof o.reason === 'string') {
      const r = o.reason.trim();
      return r.startsWith('policy_denied:') ? r.slice('policy_denied:'.length).trim() : r;
    }
  }
  return '';
}

const KNOWN_ERROR_CODES = new Set([
  'plugin_admin_required',
  'plugin_org_membership_required',
  'plugin_not_installed',
  'plugin_state_not_found',
  'plugin_not_found',
  'plugin_version_mismatch',
  'plugin_invalid_asset_path',
  'plugin_assets_not_found',
  'plugin_asset_not_found',
  'data_retention_cleanup_failed',
  'data_connection_test_failed',
  'data_connection_store_failed',
]);

/**
 * Safe, user-facing error text for dashboard surfaces (e.g. Data Platform).
 * Never surfaces raw 5xx bodies, SQL, or stack traces.
 */
export function formatUserFacingApiError(err: unknown, labelMsg: string, t: Translate): string {
  if (err instanceof ApiError) {
    const st = err.status;
    const dm = detailMessage(err.detail);

    if (err.detail && typeof err.detail === 'object') {
      const o = err.detail as Record<string, unknown>;
      if (o.code === 'requires_full_image' || o.error === 'requires_full_image') {
        return t('api_err_requires_full_image', {
          label: labelMsg,
          detail: dm || t('api_err_requires_full_image_default'),
        });
      }
      if (typeof o.code === 'string' && KNOWN_ERROR_CODES.has(o.code)) {
        const params =
          o.params && typeof o.params === 'object'
            ? (o.params as Record<string, string | number | Date>)
            : undefined;
        return t(`code_${o.code}`, params);
      }
    }

    if (st === 404) {
      // A route answering "that record isn't there" is not a missing API: say what the server said.
      return dm && dm.toLowerCase() !== 'not found'
        ? t('api_err_message', { label: labelMsg, detail: dm })
        : t('api_err_not_found', { label: labelMsg });
    }
    if (st === 402) {
      return t('api_err_plan', {
        label: labelMsg,
        detail: dm || t('api_err_plan_default'),
      });
    }
    if (st === 403) {
      return dm ? t('api_err_forbidden', { label: labelMsg, detail: dm }) : t('api_err_forbidden_default');
    }
    if (st === 401) {
      return t('api_err_unauthorized', { label: labelMsg });
    }
    if (st === 400 || st === 422) {
      if (dm) {
        return t('api_err_message', { label: labelMsg, detail: dm });
      }
      return t('api_err_validation_generic', { label: labelMsg });
    }
    if (st >= 500) {
      return t('api_err_server_generic', { label: labelMsg });
    }
    if (dm) {
      return t('api_err_message', { label: labelMsg, detail: dm });
    }
    return t('api_err_server_generic', { label: labelMsg });
  }
  if (err instanceof Error && err.message && !looksInternal(err.message)) {
    return t('api_err_message', { label: labelMsg, detail: err.message.slice(0, 200) });
  }
  return t('api_err_unknown', { label: labelMsg });
}
