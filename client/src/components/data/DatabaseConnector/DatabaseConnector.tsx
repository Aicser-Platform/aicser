'use client';

import React, { useState } from 'react';
import { Database, FlaskConical } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { RadioGroup, RadioGroupItem } from '@/components/aicser-ui/radio-group';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { plainError } from '@/lib/ui/plainError';

export interface DatabaseConnection {
    type: string;
    name: string;
    host?: string;
    port?: number;
    database?: string;
    username?: string;
    password?: string;
    schema?: string;
    uri?: string;
    connectionType?: 'manual' | 'uri';
}

interface DatabaseConnectorProps {
    onConnect: (connection: DatabaseConnection) => void;
    onTest: (connection: DatabaseConnection) => Promise<boolean>;
    loading?: boolean;
}

type FormState = {
    name: string;
    type: string;
    host: string;
    port: string;
    database: string;
    username: string;
    password: string;
    schema: string;
    uri: string;
};

const EMPTY: FormState = {
    name: '',
    type: 'postgresql',
    host: '',
    port: '5432',
    database: '',
    username: '',
    password: '',
    schema: 'public',
    uri: '',
};

const DatabaseConnector: React.FC<DatabaseConnectorProps> = ({
    onConnect,
    onTest,
    loading = false
}) => {
    const t = useTranslations('database_connector');
    const [testing, setTesting] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [connectionType, setConnectionType] = useState<'manual' | 'uri'>('manual');
    const [values, setValues] = useState<FormState>(EMPTY);
    const [errors, setErrors] = useState<Record<string, string>>({});

    const databaseTypes = [
        { value: 'postgresql', label: 'PostgreSQL', defaultPort: 5432 },
        { value: 'mysql', label: 'MySQL', defaultPort: 3306 },
        { value: 'sqlserver', label: 'SQL Server', defaultPort: 1433 },
        { value: 'snowflake', label: 'Snowflake', defaultPort: 443 },
        { value: 'bigquery', label: 'BigQuery', defaultPort: null },
        { value: 'redshift', label: 'Redshift', defaultPort: 5439 }
    ];

    const set = (key: keyof FormState, value: string) => setValues((prev) => ({ ...prev, [key]: value }));

    const handleDatabaseTypeChange = (type: string) => {
        const dbType = databaseTypes.find(db => db.value === type);
        setValues((prev) => ({ ...prev, type, port: dbType?.defaultPort ? String(dbType.defaultPort) : prev.port }));
    };

    const parseConnectionUri = (uri: string) => {
        try {
            const url = new URL(uri);
            return {
                type: url.protocol.replace(':', ''),
                host: url.hostname,
                port: url.port ? parseInt(url.port) : undefined,
                database: url.pathname.replace('/', ''),
                username: url.username,
                password: url.password
            };
        } catch {
            throw new Error(t('invalid_uri_format'));
        }
    };

    const collect = (): DatabaseConnection => {
        const nextErrors: Record<string, string> = {};
        if (connectionType === 'uri') {
            if (!values.uri.trim()) nextErrors.uri = t('please_enter_connection_uri');
            setErrors(nextErrors);
            if (Object.keys(nextErrors).length) throw new Error(t('fill_required_fields'));
            const parsed = parseConnectionUri(values.uri);
            return {
                ...parsed,
                name: values.name || `${parsed.type}_${parsed.database}`,
                uri: values.uri,
                connectionType: 'uri'
            };
        }
        if (!values.type) nextErrors.type = t('please_select_database_type');
        if (!values.host.trim()) nextErrors.host = t('please_enter_host');
        if (!values.port.trim()) nextErrors.port = t('please_enter_port');
        if (!values.database.trim()) nextErrors.database = t('please_enter_database_name');
        if (!values.username.trim()) nextErrors.username = t('please_enter_username');
        if (!values.password) nextErrors.password = t('please_enter_password');
        setErrors(nextErrors);
        if (Object.keys(nextErrors).length) throw new Error(t('fill_required_fields'));
        return {
            type: values.type,
            name: values.name || `${values.type}_${values.database}`,
            host: values.host,
            port: Number(values.port),
            database: values.database,
            username: values.username,
            password: values.password,
            schema: values.schema,
            connectionType: 'manual'
        };
    };

    const handleTestConnection = async () => {
        try {
            const connection = collect();
            setTesting(true);
            const success = await onTest(connection);
            if (success) {
                message.success(t('connection_test_success'));
            } else {
                message.error(t('connection_test_failed'));
            }
        } catch (error) {
            message.error(plainError(error, t('fill_required_fields')));
        } finally {
            setTesting(false);
        }
    };

    const handleConnect = async () => {
        try {
            const connection = collect();
            setConnecting(true);
            onConnect(connection);
            setValues(EMPTY);
            setErrors({});
            message.success(t('connection_created_success'));
        } catch (error) {
            message.error(plainError(error, t('fill_required_fields')));
        } finally {
            setConnecting(false);
        }
    };

    return (
        <AicserUi>
            <Card>
                <CardContent>
                    <h3 className="mb-3 flex items-center gap-2 text-sm font-medium">
                        <Database className="size-4" />
                        {t('connect_database')}
                    </h3>
                    <div className="flex flex-col gap-3">
                        <Field>
                            <FieldLabel>{t('connection_method')}</FieldLabel>
                            <RadioGroup
                                value={connectionType}
                                onValueChange={(value) => {
                                    setConnectionType(value as 'manual' | 'uri');
                                    setValues(EMPTY);
                                    setErrors({});
                                }}
                            >
                                <RadioGroupItem value="manual">{t('manual_configuration')}</RadioGroupItem>
                                <RadioGroupItem value="uri">{t('connection_uri')}</RadioGroupItem>
                            </RadioGroup>
                        </Field>
                        <Field>
                            <FieldLabel htmlFor="db-name">{t('connection_name')}</FieldLabel>
                            <Input id="db-name" placeholder={t('optional_connection_name')} value={values.name} onChange={(e) => set('name', e.target.value)} />
                        </Field>
                        {connectionType === 'uri' ? (
                            <Field data-invalid={errors.uri ? true : undefined}>
                                <FieldLabel htmlFor="db-uri">{t('connection_uri')}</FieldLabel>
                                <Textarea
                                    id="db-uri"
                                    rows={3}
                                    value={values.uri}
                                    placeholder={"postgres://username:password@host:port/database\nmysql://username:password@host:port/database\npostgresql://reader:NWDMCE5xdipIjRrp@hh-pgsql-public.ebi.ac.uk:5432/pfmegrnargs"}
                                    onChange={(e) => set('uri', e.target.value)}
                                />
                                {errors.uri ? <FieldError>{errors.uri}</FieldError> : null}
                            </Field>
                        ) : (
                            <>
                                <Field data-invalid={errors.type ? true : undefined}>
                                    <FieldLabel>{t('database_type')}</FieldLabel>
                                    <NativeSelect className="w-full" value={values.type} aria-label={t('database_type')} onChange={(e) => handleDatabaseTypeChange(e.target.value)}>
                                        {databaseTypes.map(db => (
                                            <NativeSelectOption key={db.value} value={db.value}>{db.label}</NativeSelectOption>
                                        ))}
                                    </NativeSelect>
                                    {errors.type ? <FieldError>{errors.type}</FieldError> : null}
                                </Field>
                                <Field data-invalid={errors.host ? true : undefined}>
                                    <FieldLabel htmlFor="db-host">{t('host')}</FieldLabel>
                                    <Input id="db-host" placeholder={t('host_placeholder')} value={values.host} onChange={(e) => set('host', e.target.value)} />
                                    {errors.host ? <FieldError>{errors.host}</FieldError> : null}
                                </Field>
                                <Field data-invalid={errors.port ? true : undefined}>
                                    <FieldLabel htmlFor="db-port">{t('port')}</FieldLabel>
                                    <Input id="db-port" type="number" value={values.port} onChange={(e) => set('port', e.target.value)} />
                                    {errors.port ? <FieldError>{errors.port}</FieldError> : null}
                                </Field>
                                <Field data-invalid={errors.database ? true : undefined}>
                                    <FieldLabel htmlFor="db-database">{t('database_name')}</FieldLabel>
                                    <Input id="db-database" placeholder={t('database_name_placeholder')} value={values.database} onChange={(e) => set('database', e.target.value)} />
                                    {errors.database ? <FieldError>{errors.database}</FieldError> : null}
                                </Field>
                                <Field data-invalid={errors.username ? true : undefined}>
                                    <FieldLabel htmlFor="db-username">{t('username')}</FieldLabel>
                                    <Input id="db-username" placeholder={t('username_placeholder')} value={values.username} onChange={(e) => set('username', e.target.value)} />
                                    {errors.username ? <FieldError>{errors.username}</FieldError> : null}
                                </Field>
                                <Field data-invalid={errors.password ? true : undefined}>
                                    <FieldLabel htmlFor="db-password">{t('password')}</FieldLabel>
                                    <Input id="db-password" type="password" autoComplete="new-password" placeholder={t('password_placeholder')} value={values.password} onChange={(e) => set('password', e.target.value)} />
                                    {errors.password ? <FieldError>{errors.password}</FieldError> : null}
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor="db-schema">{t('schema_optional')}</FieldLabel>
                                    <Input id="db-schema" placeholder={t('schema_placeholder')} value={values.schema} onChange={(e) => set('schema', e.target.value)} />
                                </Field>
                            </>
                        )}
                        <div className="flex gap-2">
                            <Button variant="outline" disabled={testing} onClick={() => void handleTestConnection()}>
                                {testing ? <Spinner /> : <FlaskConical />}
                                {t('test_connection')}
                            </Button>
                            <Button disabled={connecting || loading} onClick={() => void handleConnect()}>
                                {connecting || loading ? <Spinner /> : <Database />}
                                {t('connect')}
                            </Button>
                        </div>
                    </div>
                </CardContent>
            </Card>
        </AicserUi>
    );
};

export default DatabaseConnector;
