import { describe, expect, it } from 'vitest';
import { countIdentifiers, isIdentifierColumn, summedIdentifiers } from '../identifierColumn';

describe('identifier columns', () => {
  it('knows a record number from a measure', () => {
    for (const name of ['id', 'AGR_ID', 'ACCT', 'LNDR_CUST_NO', 'customerId', 'Loan ID', 'T03.AGR_ID']) {
      expect(isIdentifierColumn(name), name).toBe(true);
    }
    for (const name of ['ORIG_AMT', 'ACCT_BAL', 'paid', 'amount', 'days', '', undefined]) {
      expect(isIdentifierColumn(name), String(name)).toBe(false);
    }
  });

  it('finds an identifier that is added up and counts it instead', () => {
    const sql = 'SELECT sum("AGR_ID") AS "Total AGR_ID", SUM(a.ORIG_AMT) FROM "T03_AGRMT" a';
    expect(summedIdentifiers(sql)).toEqual(['AGR_ID']);
    expect(countIdentifiers(sql, ['AGR_ID'])).toBe(
      'SELECT COUNT(DISTINCT "AGR_ID") AS "count_AGR_ID", SUM(a.ORIG_AMT) FROM "T03_AGRMT" a'
    );
    expect(countIdentifiers('SELECT SUM(AGR_ID) AS total FROM t ORDER BY total', ['AGR_ID'])).toBe(
      'SELECT COUNT(DISTINCT AGR_ID) AS total FROM t ORDER BY total'
    );
  });

  it('also uses the identifiers found in the data, and leaves counts alone', () => {
    expect(summedIdentifiers('SELECT AVG(t.REFCODE) FROM t', ['T1.REFCODE'])).toEqual(['REFCODE']);
    expect(summedIdentifiers('SELECT COUNT(AGR_ID), SUM(amount * 2) FROM t')).toEqual([]);
  });
});
