'use client';

import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { CheckCircle2, CircleAlert, Zap } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { enhancedDataService, type EnterpriseConnectionConfig } from '@/services/enhancedDataService';
import { DataSourceIcon } from '@/utils/dataSourceIcons';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Field, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { Textarea } from '@/components/aicser-ui/textarea';
import { plainError } from '@/lib/ui/plainError';

interface EnterpriseConnectorTabProps {
    onConnectionCreated: (dataSource: any) => void;
    /** When set, the type picker (cards + dropdown) is hidden and the form
     * is locked to this connector type -- used when UniversalDataSourceModal
     * embeds this component and already provides its own type selector. */
    lockedType?: string;
}

type ConnectorForm = {
    type?: string;
    name?: string;
    host?: string;
    port?: number | null;
    database?: string;
    username?: string;
    password?: string;
    token?: string;
    api_key?: string;
    connection_string?: string;
    ssl_enabled: boolean;
    timeout: number | null;
    metadata?: Record<string, any>;
};

const initialForm = (lockedType?: string): ConnectorForm => ({
    ssl_enabled: true,
    timeout: 30,
    ...(lockedType ? { type: lockedType } : {}),
});

function toConfig(values: ConnectorForm): EnterpriseConnectionConfig {
    return {
        type: values.type as EnterpriseConnectionConfig['type'],
        name: values.name || '',
        host: values.host,
        port: values.port ?? undefined,
        database: values.database,
        username: values.username,
        password: values.password,
        token: values.token,
        api_key: values.api_key,
        connection_string: values.connection_string,
        ssl_enabled: values.ssl_enabled ?? true,
        timeout: values.timeout ?? 30,
        metadata: values.metadata,
    };
}

const EnterpriseConnectorTab: React.FC<EnterpriseConnectorTabProps> = ({
    onConnectionCreated,
    lockedType,
}) => {
    const t = useTranslations('data_source_modal');
    const [form, setForm] = useState<ConnectorForm>(() => initialForm(lockedType));
    const [loading, setLoading] = useState(false);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<{ success: boolean; message?: string; error?: string } | null>(null);
    const [supportedConnectors, setSupportedConnectors] = useState<any[]>([]);

    useEffect(() => {
        loadSupportedConnectors();
    }, []);

    useEffect(() => {
        if (lockedType) {
            setForm((prev) => ({ ...prev, type: lockedType }));
            setTestResult(null);
        }
    }, [lockedType]);

    const loadSupportedConnectors = async () => {
        try {
            const connectors = enhancedDataService.getSupportedEnterpriseConnectors();
            setSupportedConnectors(connectors);
        } catch (error) {
            console.error('Failed to load supported connectors:', error);
        }
    };

    const setField = <K extends keyof ConnectorForm>(key: K, value: ConnectorForm[K]) => {
        setForm((prev) => ({ ...prev, [key]: value }));
    };

    const handleTestConnection = async () => {
        const values = form;
        if (!values.type || !values.name) {
            message.error(t('required_fields'));
            return;
        }

        setTesting(true);
        setTestResult(null);

        try {
            const config = toConfig(values);
            const result = await enhancedDataService.testEnterpriseConnection(config);
            setTestResult(result);

            if (result.success) {
                message.success(t('connection_test_success'));
            } else {
                message.error(`${t('connection_test_failed')}: ${result.error}`);
            }
        } catch (error) {
            const errorMessage = plainError(error, 'Connection test failed');
            setTestResult({ success: false, error: errorMessage });
            message.error(errorMessage);
        } finally {
            setTesting(false);
        }
    };

    const handleCreateConnection = async () => {
        const values = form;

        if (!values.type || !values.name) {
            message.error(t('required_fields'));
            return;
        }

        setLoading(true);

        try {
            const config = toConfig(values);
            const result = await enhancedDataService.createEnterpriseConnection(config);

            if (result.success) {
                message.success(t('enterprise_connection_created'));
                onConnectionCreated({
                    id: result.connection_id,
                    name: values.name,
                    type: 'enterprise_connector',
                    status: 'connected',
                    created_at: new Date().toISOString(),
                });
                setForm(initialForm(lockedType));
                setTestResult(null);
            } else {
                message.error(`${t('failed_create_connection')}: ${result.error}`);
            }
        } catch (error) {
            const errorMessage = plainError(error, 'Failed to create connection');
            message.error(errorMessage);
        } finally {
            setLoading(false);
        }
    };

    const selectedConnector = supportedConnectors.find(c => c.type === form.type);

    return (
        <AicserUi>
            <div>
                {!lockedType && (
                    <>
                        <Alert title={t('enterprise_data_connectors')} className="mb-6">
                            <span className="text-muted-foreground">{t('enterprise_data_connectors_desc')}</span>
                        </Alert>

                        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
                            {supportedConnectors.map((connector) => (
                                <Card
                                    key={connector.type}
                                    className="cursor-pointer"
                                    style={{
                                        border: form.type === connector.type ? '2px solid #1890ff' : '1px solid #d9d9d9',
                                    }}
                                    onClick={() => setField('type', connector.type)}
                                >
                                    <CardContent>
                                        <div className="text-center">
                                            <div className="mb-2 flex justify-center">
                                                <DataSourceIcon type="warehouse" dbType={connector.type} size={28} />
                                            </div>
                                            <h3 className="m-0 text-base font-semibold">{connector.name}</h3>
                                            <p className="text-xs text-muted-foreground">{connector.description}</p>
                                        </div>
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    </>
                )}

                <div className="flex flex-col gap-4">
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        {!lockedType && (
                            <Field>
                                <FieldLabel>{t('connector_type')}</FieldLabel>
                                <NativeSelect className="w-full" value={form.type || ''} onChange={(e) => setField('type', e.target.value)}>
                                    <NativeSelectOption value="">{t('select_connector_type')}</NativeSelectOption>
                                    {supportedConnectors.map((connector) => (
                                        <NativeSelectOption key={connector.type} value={connector.type}>
                                            {connector.name}
                                        </NativeSelectOption>
                                    ))}
                                </NativeSelect>
                            </Field>
                        )}
                        <Field className={lockedType ? 'md:col-span-2' : undefined}>
                            <FieldLabel>{t('connection_name')}</FieldLabel>
                            <Input
                                placeholder={t('connection_name_placeholder')}
                                value={form.name || ''}
                                onChange={(e) => setField('name', e.target.value)}
                            />
                        </Field>
                    </div>

                    {selectedConnector && (
                        <Alert title={`${selectedConnector.name} Configuration`}>
                            <span className="text-muted-foreground">{selectedConnector.description}</span>
                        </Alert>
                    )}

                    <Accordion type="multiple">
                        <AccordionItem value="basic">
                            <AccordionTrigger>{t('basic_configuration')}</AccordionTrigger>
                            <AccordionContent>
                                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                    <Field>
                                        <FieldLabel>{t('host')}</FieldLabel>
                                        <Input placeholder={t('host_placeholder')} value={form.host || ''} onChange={(e) => setField('host', e.target.value)} />
                                    </Field>
                                    <Field>
                                        <FieldLabel>{t('port')}</FieldLabel>
                                        <NumberInput placeholder={t('port_placeholder')} value={form.port} onChange={(v) => setField('port', v)} />
                                    </Field>
                                    <Field>
                                        <FieldLabel>{t('database')}</FieldLabel>
                                        <Input placeholder={t('database_placeholder')} value={form.database || ''} onChange={(e) => setField('database', e.target.value)} />
                                    </Field>
                                    <Field>
                                        <FieldLabel>{t('username')}</FieldLabel>
                                        <Input placeholder={t('username')} value={form.username || ''} onChange={(e) => setField('username', e.target.value)} />
                                    </Field>
                                </div>
                                <Field className="mt-4">
                                    <FieldLabel>{t('password')}</FieldLabel>
                                    <Input
                                        type="password"
                                        autoComplete="new-password"
                                        placeholder={t('password')}
                                        value={form.password || ''}
                                        onChange={(e) => setField('password', e.target.value)}
                                    />
                                </Field>
                            </AccordionContent>
                        </AccordionItem>
                        <AccordionItem value="advanced">
                            <AccordionTrigger>{t('advanced_configuration')}</AccordionTrigger>
                            <AccordionContent>
                                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                                    <Field>
                                        <FieldLabel>{t('token')}</FieldLabel>
                                        <Input placeholder={t('token_placeholder')} value={form.token || ''} onChange={(e) => setField('token', e.target.value)} />
                                    </Field>
                                    <Field>
                                        <FieldLabel>{t('api_key')}</FieldLabel>
                                        <Input placeholder={t('api_key')} value={form.api_key || ''} onChange={(e) => setField('api_key', e.target.value)} />
                                    </Field>
                                </div>
                                <Field className="mt-4">
                                    <FieldLabel>{t('connection_string')}</FieldLabel>
                                    <Textarea
                                        placeholder={t('connection_string_placeholder')}
                                        rows={3}
                                        value={form.connection_string || ''}
                                        onChange={(e) => setField('connection_string', e.target.value)}
                                    />
                                </Field>
                                <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
                                    <Field>
                                        <FieldLabel>{t('ssl_enabled')}</FieldLabel>
                                        <Switch checked={form.ssl_enabled} onCheckedChange={(checked) => setField('ssl_enabled', checked)} />
                                    </Field>
                                    <Field>
                                        <FieldLabel>{t('timeout_seconds')}</FieldLabel>
                                        <NumberInput min={5} max={300} value={form.timeout} onChange={(v) => setField('timeout', v)} />
                                    </Field>
                                </div>
                            </AccordionContent>
                        </AccordionItem>
                    </Accordion>

                    <div className="mt-2 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <Button variant="outline" disabled={testing} onClick={() => void handleTestConnection()}>
                                {testing ? <Spinner /> : <Zap />}
                                {t('test_connection')}
                            </Button>
                            {testResult && (
                                <Badge variant={testResult.success ? 'default' : 'destructive'}>
                                    {testResult.success ? <CheckCircle2 className="size-3" /> : <CircleAlert className="size-3" />}
                                    {testResult.success ? t('connection_successful') : t('connection_failed')}
                                </Badge>
                            )}
                        </div>
                        <Button disabled={loading || !testResult?.success} onClick={() => void handleCreateConnection()}>
                            {loading ? <Spinner /> : null}
                            {t('create_connection')}
                        </Button>
                    </div>

                    {testResult && !testResult.success && (
                        <Alert variant="destructive" title={t('connection_test_failed')}>
                            <span className="text-muted-foreground">{testResult.error}</span>
                        </Alert>
                    )}
                </div>
            </div>
        </AicserUi>
    );
};

export default EnterpriseConnectorTab;
