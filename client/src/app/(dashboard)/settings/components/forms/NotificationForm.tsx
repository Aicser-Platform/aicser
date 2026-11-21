import React from 'react';
import { Form, Switch, Typography } from 'antd';
import { useTranslations } from 'next-intl';
import { NotificationFormValues } from '../../types';

const { Text } = Typography;
export const ROW: React.CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '12px 0', borderBottom: '1px solid var(--ant-color-split)' };

interface NotificationFormProps {
  form: any;
  initialValues?: Partial<NotificationFormValues>;
  onFinish: (values: NotificationFormValues) => void;
  disabled?: boolean;
}

export const NotificationForm: React.FC<NotificationFormProps> = ({
  form,
  initialValues,
  onFinish,
  disabled = false,
}) => {
  const t = useTranslations('settings');
  // One row per setting: what it is on the left, its switch on the right (same as Alerts on this device).
  return (
    <Form
      form={form}
      layout="vertical"
      onFinish={onFinish}
      initialValues={initialValues}
      disabled={disabled}
    >
      <div style={ROW}>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Text strong>{t('notif_email_title')}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>{t('notif_email_desc_short')}</Text>
        </div>
        <Form.Item name="email_notifications" valuePropName="checked" noStyle><Switch aria-label={t('notif_email_title')} /></Form.Item>
      </div>
      <div style={ROW}>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Text strong>{t('notif_push_title')}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>{t('notif_push_desc_short')}</Text>
        </div>
        <Form.Item name="push_notifications" valuePropName="checked" noStyle><Switch aria-label={t('notif_push_title')} /></Form.Item>
      </div>
      <div style={ROW}>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <Text strong>{t('notif_digest_title')}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>{t('notif_digest_desc_short')}</Text>
        </div>
        <Form.Item name="daily_digest" valuePropName="checked" noStyle><Switch aria-label={t('notif_digest_title')} /></Form.Item>
      </div>
    </Form>
  );
};
