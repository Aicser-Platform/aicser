import React, { useEffect } from 'react';
import { Card, Form, Button, Alert } from 'antd';
import { notify as message } from '@/lib/ui/notify';
import { SaveOutlined } from '@ant-design/icons';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { SecurityForm } from './forms/SecurityForm';
import { TwoFactorSetting } from './TwoFactorSetting';
import type { TabComponentProps } from '../page';

export const SecurityTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings');
  const [form] = Form.useForm();
  const { securitySettings, loading, updateSecuritySettings } = useSettingsStore();

  useEffect(() => {
    onSetAction?.(
      <Button type="primary" icon={<SaveOutlined />} onClick={() => form.submit()} loading={loading}>
        {t('save_changes')}
      </Button>
    );
  }, [loading, onSetAction]); // eslint-disable-line react-hooks/exhaustive-deps

  // Data fetching is now handled by the parent SettingsPage based on active tab

  useEffect(() => {
    if (securitySettings) {
      form.setFieldsValue({
        session_timeout: securitySettings.session_timeout || 60,
        login_notifications: securitySettings.login_notifications !== false,
        suspicious_activity_alerts: securitySettings.suspicious_activity_alerts !== false,
      });
    }
  }, [securitySettings, form]);

  // Sent here because the organization requires two-step sign-in (utils/api.ts).
  const twoStepRequired = useSearchParams()?.get('two_step') === 'required';

  const handleSubmit = async (values: any) => {
    try {
      await updateSecuritySettings(values);
      message.success(t('security_update_success'));
    } catch (error: any) {
      message.error(error?.message || t('security_update_failed'));
    }
  };

  return (
    <Card
      size="small"
      variant="borderless"
      style={{ background: 'var(--color-fill-quaternary)', borderRadius: 8 }}
    >
      {twoStepRequired ? (
        <Alert type="warning" showIcon style={{ marginBottom: 12 }} message={t('two_step_required_by_org')} />
      ) : null}
      <TwoFactorSetting />
      <SecurityForm form={form} onFinish={handleSubmit} />
    </Card>
  );
};
