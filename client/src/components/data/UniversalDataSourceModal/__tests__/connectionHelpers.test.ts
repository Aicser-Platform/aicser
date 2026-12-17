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
