'use client';

import React from 'react';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { AicserUi } from '@/components/aicser-ui/scope';

export interface StatCardProps {
  /** Icon shown alongside the label. */
  icon: React.ReactNode;
  /** Small muted label. */
  label: string;
  /** Large bold primary value. */
  value: React.ReactNode;
  /** Optional small hint line shown below the value. */
  hint?: React.ReactNode;
  className?: string;
}

/**
 * Generic, reusable stat tile — small label + icon, large value, optional hint.
 * Used across settings/admin surfaces wherever a quick metric needs a card.
 */
export function StatCard({ icon, label, value, hint, className = '' }: StatCardProps) {
  return (
    <AicserUi>
      <Card className={`rounded-xl py-3 ${className}`}>
        <CardContent>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-muted-foreground">
            <span className="shrink-0 text-sm leading-none">{icon}</span>
            <span>{label}</span>
          </div>
          <div className="mt-1.5 text-xl font-bold leading-[1.3] text-foreground">{value}</div>
          {hint != null && (
            <div className="mt-0.5 text-xs leading-[1.4] text-muted-foreground">{hint}</div>
          )}
        </CardContent>
      </Card>
    </AicserUi>
  );
}

export default StatCard;
