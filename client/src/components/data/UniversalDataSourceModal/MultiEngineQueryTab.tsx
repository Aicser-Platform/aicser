'use client';

import React, { useState, useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { BarChart3, CheckCircle2, Rocket, Zap } from 'lucide-react';
import { enhancedDataService } from '@/services/enhancedDataService';
import { getStoredDataSourcePreference } from '@/stores/useDataSourceStore';
import { getChatHref } from '@/utils/appPaths';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Separator } from '@/components/aicser-ui/separator';

const MultiEngineQueryTab: React.FC = () => {
    const t = useTranslations('data_source_modal');
    const [availableEngines, setAvailableEngines] = useState<any[]>([]);
    const [healthStatus, setHealthStatus] = useState<Record<string, boolean>>({});

    useEffect(() => {
        loadQueryEngines();
        checkEngineHealth();
    }, []);

    const loadQueryEngines = async () => {
        try {
            const engines = enhancedDataService.getAvailableQueryEngines();
            setAvailableEngines(engines);
        } catch (error) {
            console.error('Failed to load query engines:', error);
        }
    };

    const checkEngineHealth = async () => {
        try {
            const result = await enhancedDataService.healthCheck();
            if (result.success && result.services) {
                setHealthStatus(result.services);
            }
        } catch (error) {
            console.error('Failed to check engine health:', error);
        }
    };

    const getEngineIcon = (type: string) => {
        switch (type) {
            case 'duckdb':
                return '🦆';
            case 'cube':
                return '📊';
            case 'spark':
                return '⚡';
            case 'direct_sql':
                return '🗄️';
            case 'pandas':
                return '🐼';
            default:
                return '🔧';
        }
    };

    const getEngineColor = (type: string) => {
        switch (type) {
            case 'duckdb':
                return '#1890ff';
            case 'cube':
                return '#722ed1';
            case 'spark':
                return '#fa8c16';
            case 'direct_sql':
                return '#52c41a';
            case 'pandas':
                return '#eb2f96';
            default:
                return '#666';
        }
    };

    const getEnginePerformance = (type: string) => {
        switch (type) {
            case 'duckdb':
                return { speed: 95, memory: 80, scalability: 70 };
            case 'cube':
                return { speed: 90, memory: 75, scalability: 95 };
            case 'spark':
                return { speed: 85, memory: 60, scalability: 100 };
            case 'direct_sql':
                return { speed: 80, memory: 90, scalability: 60 };
            case 'pandas':
                return { speed: 70, memory: 85, scalability: 40 };
            default:
                return { speed: 50, memory: 50, scalability: 50 };
        }
    };

    const meter = (label: string, percent: number, color: string) => (
        <div className="mt-2">
            <div className="mb-1 flex items-center justify-between text-[10px]">
                <span>{label}</span>
                <span>{percent}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div className="h-full" style={{ width: `${percent}%`, backgroundColor: color }} />
            </div>
        </div>
    );

    return (
        <AicserUi>
            <div>
                <Alert title={t('multi_engine_title')} className="mb-6">
                    <span className="text-muted-foreground">{t('multi_engine_desc')}</span>
                </Alert>

                <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
                    {availableEngines.map((engine) => {
                        const performance = getEnginePerformance(engine.type);
                        const isHealthy = healthStatus[engine.type] !== false;
                        const color = getEngineColor(engine.type);

                        return (
                            <Card
                                key={engine.type}
                                style={{
                                    border: `1px solid ${color}20`,
                                    borderLeft: `4px solid ${color}`,
                                }}
                            >
                                <CardContent>
                                    <div className="mb-4 text-center">
                                        <div className="mb-2 text-[32px]">{getEngineIcon(engine.type)}</div>
                                        <h3 className="m-0 text-base font-semibold" style={{ color }}>{engine.name}</h3>
                                        <p className="text-xs text-muted-foreground">{engine.description}</p>
                                        <div className="mt-2">
                                            {isHealthy ? (
                                                <Badge>
                                                    <CheckCircle2 className="size-3" />
                                                    {t('healthy')}
                                                </Badge>
                                            ) : (
                                                <Badge variant="warning">{t('checking')}</Badge>
                                            )}
                                        </div>
                                    </div>
                                    <Separator className="my-3" />
                                    <div className="mb-3">
                                        <div className="text-[11px] font-semibold">{t('performance')}</div>
                                        {meter(t('speed'), performance.speed, color)}
                                        {meter(t('memory_efficiency'), performance.memory, color)}
                                        {meter(t('scalability'), performance.scalability, color)}
                                    </div>
                                    <div className="mt-3">
                                        <div className="text-[11px] font-semibold">{t('best_for')}</div>
                                        <div className="mt-1.5 flex flex-wrap gap-1">
                                            {engine.suitable_for.map((use: string) => (
                                                <Badge key={use} variant="outline" className="text-[9px]">{use}</Badge>
                                            ))}
                                        </div>
                                    </div>
                                </CardContent>
                            </Card>
                        );
                    })}
                </div>

                <Card className="mb-4">
                    <CardContent>
                        <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold">
                            <Zap className="size-4" />
                            {t('intelligent_engine_selection')}
                        </h3>
                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 dark:bg-emerald-950/30">
                                <div className="font-semibold">{t('automatic_selection')}</div>
                                <p className="mt-2 text-xs">{t('automatic_selection_desc')}</p>
                            </div>
                            <div className="rounded-lg border border-indigo-300 bg-indigo-50 p-3 dark:bg-indigo-950/30">
                                <div className="font-semibold">{t('manual_override')}</div>
                                <p className="mt-2 text-xs">{t('manual_override_desc')}</p>
                            </div>
                        </div>
                    </CardContent>
                </Card>

                <Alert variant="success" title={t('query_engine_optimization')}>
                    <div className="text-muted-foreground">
                        <p className="mb-2"><strong>{t('small_data_label')}</strong> {t('small_data_desc')}</p>
                        <p className="mb-2"><strong>{t('medium_data_label')}</strong> {t('medium_data_desc')}</p>
                        <p className="mb-2"><strong>{t('large_data_label')}</strong> {t('large_data_desc')}</p>
                        <p className="mb-2"><strong>{t('bi_label')}</strong> {t('bi_desc')}</p>
                        <p className="mb-0"><strong>{t('realtime_label')}</strong> {t('realtime_desc')} {t('streams_ingestion_hint')}</p>
                    </div>
                </Alert>

                <div className="mt-6 flex justify-center gap-2">
                    <Button onClick={() => { window.location.href = '/dashboards'; }}>
                        <Rocket />
                        {t('try_query_studio')}
                    </Button>
                    <Button
                        variant="outline"
                        onClick={() => {
                            window.location.href = getChatHref({
                                data_source_id: getStoredDataSourcePreference().id,
                            });
                        }}
                    >
                        <BarChart3 />
                        {t('ai_powered_analysis')}
                    </Button>
                </div>
            </div>
        </AicserUi>
    );
};

export default MultiEngineQueryTab;
