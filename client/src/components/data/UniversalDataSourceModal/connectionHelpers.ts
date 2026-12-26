/**
 * Pure helpers of the Connect window (UniversalDataSourceModal): no React, so they can be tested on their own.
 */

export interface ConnectionConfig {
  // Basic connection
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;

  // Advanced options
  sslMode: string;
  connectionPool: boolean;
  minConnections: number;
  maxConnections: number;
  connectionTimeout: number;

  // SQL Server
  trustServerCertificate?: boolean;
  driver?: string;
  // NoSQL
  authSource?: string; // MongoDB auth database
  datacenter?: string; // Cassandra datacenter/local_dc
  // Enterprise features
  sshHost?: string;
  sshPort?: number;
  sshUsername?: string;
  sshPassword?: string;
  sshKeyPath?: string;
  sslCert?: string;
  sslKey?: string;
  sslCA?: string;

  // Cloud storage and data lake fields
  storageUri?: string;
  /** S3-compatible vendor when db type is s3_parquet (aws, azure, gcp, minio, …). */
  storageProvider?: string;
  accessKey?: string;
  secretKey?: string;
  region?: string;
  endpoint?: string;
  accountName?: string;
  accountKey?: string;
  sasToken?: string;
  gcpProjectId?: string;
  gcpCredentials?: string;
  fileFormat?: string; // For S3/Azure Blob files (e.g., 'parquet', 'csv', 'json')
  snapshotId?: number; // For Iceberg time travel
  version?: number; // For Delta Lake time travel
  timestamp?: string; // For Delta Lake time travel
  // API source: path, method, headers, optional max rows, and auth
  apiPath?: string;
  apiMethod?: string;
  apiHeaders?: string;
  max_rows?: number;
  /** API auth: 'none' | 'basic' | 'bearer' | 'api_key'. When basic, use apiBasicUsername + password. */
  authType?: string;
  /** Basic Auth username (only when authType === 'basic'). */
  apiBasicUsername?: string;
  /** Prometheus base URL (no trailing path), e.g. http://prometheus:9090 */
  prometheusUrl?: string;
}

/** Parse Google Sheet URL; extract spreadsheet ID and optional gid from ?gid= #gid= or &gid= */
export function parseGoogleSheetUrl(url: string): { sheetId: string | null; gid: string | null } {
  const s = (url || '').trim();
  if (!s) return { sheetId: null, gid: null };
  const idMatch = s.match(/\/d\/([a-zA-Z0-9_-]+)/);
  const gidMatch = s.match(/[?#&]gid=(\d+)/i);
  return {
    sheetId: idMatch ? idMatch[1] : null,
    gid: gidMatch ? gidMatch[1] : null,
  };
}

export function s3InteropStorageUri(uri: string, provider: string): boolean {
  const u = (uri || '').trim();
  const p = (provider || 'aws').toLowerCase();
  if (u.startsWith('s3://')) return true;
  if (p === 'azure' && (u.startsWith('azure://') || u.startsWith('abfss://'))) return true;
  if (p === 'gcp' && (u.startsWith('gs://') || u.startsWith('gcs://'))) return true;
  return false;
}

export function hasS3CompatibleCredentials(
  selectedDatabaseType: string,
  connectionConfig: ConnectionConfig,
): boolean {
  if (selectedDatabaseType === 's3_parquet') {
    const provider = connectionConfig.storageProvider || 'aws';
    return Boolean(
      connectionConfig.accessKey &&
        connectionConfig.secretKey &&
        s3InteropStorageUri(connectionConfig.storageUri || '', provider),
    );
  }
  if (selectedDatabaseType === 'azure_blob') {
    const uri = connectionConfig.storageUri || '';
    return Boolean(
      connectionConfig.accessKey &&
        connectionConfig.secretKey &&
        (uri.startsWith('azure://') || uri.startsWith('abfss://')),
    );
  }
  if (selectedDatabaseType === 'gcp_cloud_storage') {
    const uri = connectionConfig.storageUri || '';
    return Boolean(
      connectionConfig.accessKey &&
        connectionConfig.secretKey &&
        (uri.startsWith('gs://') || uri.startsWith('gcs://')),
    );
  }
  if (connectionConfig.storageUri?.startsWith('s3://')) {
    return Boolean(connectionConfig.accessKey && connectionConfig.secretKey);
  }
  return false;
}

/** Database schemes a pasted connection string may start with, and the form they open. */
const SCHEME_TYPES: Record<string, string> = {
  postgres: 'postgresql',
  postgresql: 'postgresql',
  mysql: 'mysql',
  mariadb: 'mysql',
  mssql: 'sqlserver',
  sqlserver: 'sqlserver',
  clickhouse: 'clickhouse',
  snowflake: 'snowflake',
  redshift: 'redshift',
};

/** A pasted connection string, recognised: the database type it opens and the URL in the form the
 * connection form parses (`postgres://` becomes `postgresql://`, drivers like `+psycopg2` are kept).
 * Null when it isn't one. */
export function recogniseConnectionString(text: string): { dbType: string; url: string } | null {
  const raw = text.trim();
  const m = /^([a-z][a-z0-9]*)(\+[a-z0-9_]+)?:\/\/(.+)$/i.exec(raw);
  if (!m) return null;
  const scheme = m[1].toLowerCase();
  const dbType = SCHEME_TYPES[scheme];
  if (!dbType || (!m[3].includes('@') && !/^[^/?]+[:/]/.test(m[3]))) return null;
  const dialect = dbType === 'sqlserver' ? 'mssql' : dbType;
  return { dbType, url: `${dialect}${m[2] ?? ''}://${m[3]}` };
}
