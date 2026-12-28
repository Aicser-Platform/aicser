import { describe, expect, it } from 'vitest';
import { hasS3CompatibleCredentials, parseGoogleSheetUrl, s3InteropStorageUri, type ConnectionConfig } from '../connectionHelpers';

const base = { host: '', port: 0, database: '', username: '', password: '', sslMode: '', connectionPool: false,
  minConnections: 0, maxConnections: 0, connectionTimeout: 0 } as ConnectionConfig;

describe('connection helpers', () => {
  it('reads a Google Sheet id and tab', () => {
    expect(parseGoogleSheetUrl('https://docs.google.com/spreadsheets/d/abc_123/edit#gid=42')).toEqual({ sheetId: 'abc_123', gid: '42' });
    expect(parseGoogleSheetUrl('')).toEqual({ sheetId: null, gid: null });
  });

  it('accepts each cloud store only with its own address', () => {
    expect(s3InteropStorageUri('s3://bucket/x', 'aws')).toBe(true);
    expect(s3InteropStorageUri('gs://bucket/x', 'gcp')).toBe(true);
    expect(s3InteropStorageUri('gs://bucket/x', 'aws')).toBe(false);
  });

  it('needs both keys and a matching address', () => {
    const ok = { ...base, accessKey: 'a', secretKey: 'b', storageUri: 's3://b/x' };
    expect(hasS3CompatibleCredentials('s3_parquet', ok)).toBe(true);
    expect(hasS3CompatibleCredentials('s3_parquet', { ...ok, secretKey: '' })).toBe(false);
    expect(hasS3CompatibleCredentials('azure_blob', ok)).toBe(false);
  });
});

describe('recogniseConnectionString', () => {
  it('opens the right form for common database URLs', async () => {
    const { recogniseConnectionString } = await import('../connectionHelpers');
    expect(recogniseConnectionString('postgres://ana:pw@db.example.com:5432/shop')).toEqual({
      dbType: 'postgresql', url: 'postgresql://ana:pw@db.example.com:5432/shop',
    });
    expect(recogniseConnectionString(' mysql+pymysql://u:p@h/db ')).toEqual({ dbType: 'mysql', url: 'mysql+pymysql://u:p@h/db' });
    expect(recogniseConnectionString('sqlserver://u:p@h:1433/db')?.url).toBe('mssql://u:p@h:1433/db');
  });

  it('ignores anything that is not a database URL', async () => {
    const { recogniseConnectionString } = await import('../connectionHelpers');
    expect(recogniseConnectionString('https://example.com/data.csv')).toBeNull();
    expect(recogniseConnectionString('orders')).toBeNull();
    expect(recogniseConnectionString('postgres://')).toBeNull();
  });
});
