/**
 * RoleBadge Component
 *
 * Displays a user's role with appropriate styling and colors.
 */

import React from 'react';
import { Crown, Eye, User, Users } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { useUiText } from '@/lib/i18n/uiText';
export type RoleType = 'owner' | 'admin' | 'member' | 'viewer' | 'project_owner' | 'project_editor' | 'project_viewer';

interface RoleBadgeProps {
  role: RoleType | string;
  size?: 'small' | 'middle' | 'large';
  showIcon?: boolean;
}

const roleConfig: Record<string, { className: string; icon: React.ReactNode; label: string }> = {
  owner: {
    className: 'border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-300',
    icon: <Crown />,
    label: 'Owner',
  },
  admin: {
    className: '',
    icon: <Users />,
    label: 'Admin',
  },
  member: {
    className: 'border-transparent bg-green-600/15 text-green-700 dark:text-green-300',
    icon: <User />,
    label: 'Member',
  },
  viewer: {
    className: '',
    icon: <Eye />,
    label: 'Viewer',
  },
  project_owner: {
    className: 'border-transparent bg-purple-500/15 text-purple-700 dark:text-purple-300',
    icon: <Crown />,
    label: 'Project Owner',
  },
  project_editor: {
    className: 'border-transparent bg-cyan-500/15 text-cyan-800 dark:text-cyan-300',
    icon: <User />,
    label: 'Project Editor',
  },
  project_viewer: {
    className: '',
    icon: <Eye />,
    label: 'Project Viewer',
  },
};

export const RoleBadge: React.FC<RoleBadgeProps> = ({
  role,
  size = 'middle',
  showIcon = true,
}) => {
  const uiText = useUiText();
  const normalizedRole = role.toLowerCase();
  const config = roleConfig[normalizedRole] || {
    className: '',
    icon: <User />,
    label: role,
  };
  const variant = config.className ? 'outline' : (normalizedRole === 'admin' ? 'default' : 'secondary');

  return (
    <AicserUiInline>
      <Badge variant={variant} className={`${config.className} ${size === 'small' ? 'h-4 text-[10px]' : size === 'large' ? 'h-6 text-sm' : ''}`}>
        {showIcon ? config.icon : null}
        {uiText(config.label)}
      </Badge>
    </AicserUiInline>
  );
};
