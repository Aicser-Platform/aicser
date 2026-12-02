'use client';

import React from 'react';
import { Heart, Lightbulb, PauseCircle, PlayCircle, Rocket, RotateCw, Settings, Star, Zap } from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Separator } from '@/components/aicser-ui/separator';
import { Stat } from '@/components/aicser-ui/description-list';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

const actionVariant = (type?: 'primary' | 'default' | 'dashed' | 'link' | 'text') => {
  if (type === 'primary') return 'default' as const;
  if (type === 'link') return 'link' as const;
  if (type === 'text') return 'ghost' as const;
  return 'outline' as const;
};

interface UIEnhancementsProps {
  type?: 'dashboard' | 'chart' | 'query' | 'data' | 'analytics';
  title?: string;
  description?: string;
  status?: 'active' | 'inactive' | 'loading' | 'error' | 'success';
  metrics?: {
    value: number | string;
    label: string;
    trend?: 'up' | 'down' | 'stable';
    color?: string;
  }[];
  actions?: {
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    type?: 'primary' | 'default' | 'dashed' | 'link' | 'text';
    disabled?: boolean;
  }[];
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

const UIEnhancements: React.FC<UIEnhancementsProps> = ({
  type = 'dashboard',
  title,
  description,
  status = 'active',
  metrics = [],
  actions = [],
  children,
  className,
  style
}) => {
  const getStatusColor = () => {
    switch (status) {
      case 'active':
        return '#52c41a';
      case 'inactive':
        return '#d9d9d9';
      case 'loading':
        return '#1890ff';
      case 'error':
        return '#ff4d4f';
      case 'success':
        return '#52c41a';
      default:
        return '#1890ff';
    }
  };

  const getStatusIcon = () => {
    switch (status) {
      case 'active':
        return <PlayCircle style={{ color: getStatusColor() }} />;
      case 'inactive':
        return <PauseCircle style={{ color: getStatusColor() }} />;
      case 'loading':
        return <RotateCw className="animate-spin" style={{ color: getStatusColor() }} />;
      case 'error':
        return <Zap style={{ color: getStatusColor() }} />;
      case 'success':
        return <Star style={{ color: getStatusColor() }} />;
      default:
        return <Lightbulb style={{ color: getStatusColor() }} />;
    }
  };

  const getTypeIcon = () => {
    switch (type) {
      case 'dashboard':
        return <Rocket style={{ width: 24, height: 24, color: '#1890ff' }} />;
      case 'chart':
        return <Zap style={{ width: 24, height: 24, color: '#722ed1' }} />;
      case 'query':
        return <Lightbulb style={{ width: 24, height: 24, color: '#52c41a' }} />;
      case 'data':
        return <Heart style={{ width: 24, height: 24, color: '#fa8c16' }} />;
      case 'analytics':
        return <Star style={{ width: 24, height: 24, color: '#eb2f96' }} />;
      default:
        return <Settings style={{ width: 24, height: 24, color: '#1890ff' }} />;
    }
  };

  return (
    <AicserUi>
    <Card
      className={className}
      style={{
        borderRadius: '12px',
        boxShadow: '0 4px 12px rgba(0, 0, 0, 0.05)',
        border: '1px solid #f0f0f0',
        transition: 'all 0.3s ease',
        ...style
      }}
    >
      <CardContent>
      <div className="flex flex-col gap-4" style={{ width: '100%' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <div className="flex items-center gap-3">
            {getTypeIcon()}
            <div>
              {title && (
                <h4 className="m-0 text-lg font-medium" style={{ color: '#262626' }}>
                  {title}
                </h4>
              )}
              {description && (
                <p className="m-0 text-sm text-muted-foreground">
                  {description}
                </p>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={status === 'error' ? 'destructive' : status === 'active' || status === 'success' ? 'default' : 'outline'}>
              {status.charAt(0).toUpperCase() + status.slice(1)}
            </Badge>
            {getStatusIcon()}
          </div>
        </div>

        {metrics.length > 0 && (
          <>
            <Separator />
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${metrics.length}, minmax(0, 1fr))`, gap: 16 }}>
              {metrics.map((metric, index) => (
                <Stat
                  key={index}
                  label={metric.label}
                  value={
                    <span style={{ color: metric.color || '#262626', fontSize: 20, fontWeight: 600 }}>
                      {metric.trend === 'up' ? '↗ ' : metric.trend === 'down' ? '↘ ' : '→ '}
                      {metric.value}
                    </span>
                  }
                />
              ))}
            </div>
          </>
        )}

        {children && (
          <div style={{ marginTop: '16px' }}>
            {children}
          </div>
        )}

        {actions.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {actions.map((action, index) => (
              <Tooltip key={index}>
                <TooltipTrigger asChild>
                  <Button
                    variant={actionVariant(action.type)}
                    onClick={action.onClick}
                    disabled={action.disabled}
                  >
                    {action.icon}
                    {action.label}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{action.label}</TooltipContent>
              </Tooltip>
            ))}
          </div>
        ) : null}
      </div>
      </CardContent>
    </Card>
    </AicserUi>
  );
};

// Enhanced Dashboard Card
export const DashboardCard: React.FC<{
  title: string;
  description: string;
  status: 'active' | 'inactive' | 'loading' | 'error' | 'success';
  metrics: {
    value: number | string;
    label: string;
    trend?: 'up' | 'down' | 'stable';
    color?: string;
  }[];
  actions: {
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    type?: 'primary' | 'default' | 'dashed' | 'link' | 'text';
    disabled?: boolean;
  }[];
  children?: React.ReactNode;
}> = ({ title, description, status, metrics, actions, children }) => (
  <UIEnhancements
    type="dashboard"
    title={title}
    description={description}
    status={status}
    metrics={metrics}
    actions={actions}
  >
    {children}
  </UIEnhancements>
);

// Enhanced Chart Card
export const ChartCard: React.FC<{
  title: string;
  description: string;
  status: 'active' | 'inactive' | 'loading' | 'error' | 'success';
  children: React.ReactNode;
  actions?: {
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    type?: 'primary' | 'default' | 'dashed' | 'link' | 'text';
    disabled?: boolean;
  }[];
}> = ({ title, description, status, children, actions = [] }) => (
  <UIEnhancements
    type="chart"
    title={title}
    description={description}
    status={status}
    actions={actions}
  >
    {children}
  </UIEnhancements>
);

// Enhanced Query Card
export const QueryCard: React.FC<{
  title: string;
  description: string;
  status: 'active' | 'inactive' | 'loading' | 'error' | 'success';
  children: React.ReactNode;
  actions?: {
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    type?: 'primary' | 'default' | 'dashed' | 'link' | 'text';
    disabled?: boolean;
  }[];
}> = ({ title, description, status, children, actions = [] }) => (
  <UIEnhancements
    type="query"
    title={title}
    description={description}
    status={status}
    actions={actions}
  >
    {children}
  </UIEnhancements>
);

// Enhanced Data Card
export const DataCard: React.FC<{
  title: string;
  description: string;
  status: 'active' | 'inactive' | 'loading' | 'error' | 'success';
  metrics: {
    value: number | string;
    label: string;
    trend?: 'up' | 'down' | 'stable';
    color?: string;
  }[];
  children?: React.ReactNode;
  actions?: {
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    type?: 'primary' | 'default' | 'dashed' | 'link' | 'text';
    disabled?: boolean;
  }[];
}> = ({ title, description, status, metrics, children, actions = [] }) => (
  <UIEnhancements
    type="data"
    title={title}
    description={description}
    status={status}
    metrics={metrics}
    actions={actions}
  >
    {children}
  </UIEnhancements>
);

// Enhanced Analytics Card
export const AnalyticsCard: React.FC<{
  title: string;
  description: string;
  status: 'active' | 'inactive' | 'loading' | 'error' | 'success';
  metrics: {
    value: number | string;
    label: string;
    trend?: 'up' | 'down' | 'stable';
    color?: string;
  }[];
  children?: React.ReactNode;
  actions?: {
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    type?: 'primary' | 'default' | 'dashed' | 'link' | 'text';
    disabled?: boolean;
  }[];
}> = ({ title, description, status, metrics, children, actions = [] }) => (
  <UIEnhancements
    type="analytics"
    title={title}
    description={description}
    status={status}
    metrics={metrics}
    actions={actions}
  >
    {children}
  </UIEnhancements>
);

export default UIEnhancements;
