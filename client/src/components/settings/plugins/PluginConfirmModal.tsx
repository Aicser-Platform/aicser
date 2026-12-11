'use client';

import React from 'react';
import { Modal } from 'antd';
import { ExclamationCircleOutlined } from '@ant-design/icons';
import { useTranslations } from 'next-intl';
import type { PluginStateItem } from '@/services/pluginService';

interface PluginConfirmModalProps {
  plugin: PluginStateItem | null;
  open: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const PluginConfirmModal: React.FC<PluginConfirmModalProps> = ({
  plugin,
  open,
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const t = useTranslations('plugins');
  if (!plugin) return null;

  return (
    <Modal
      open={open}
      title={
        <span className="flex items-center gap-2">
          <ExclamationCircleOutlined className="text-[var(--ant-color-warning)]" />
          <span>{t('confirm_disable_title', { name: plugin.name })}</span>
        </span>
      }
      okText={t('confirm_disable_ok')}
      okButtonProps={{ danger: true, loading, 'data-testid': 'confirm-disable-plugin-btn' }}
      cancelText={t('confirm_disable_cancel')}
      onOk={onConfirm}
      onCancel={onCancel}
      destroyOnClose
    >
      <p className="mt-2 text-sm leading-relaxed text-[var(--ant-color-text-secondary)]">
        {t('confirm_disable_body')}
      </p>
    </Modal>
  );
};

