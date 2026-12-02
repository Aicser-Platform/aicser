import { describe, expect, it } from 'vitest';
import { eventLabel } from '../components/AuditLogTab';

describe('eventLabel', () => {
  it('reads a route id as an action and leaves older names alone', () => {
    expect(eventLabel('data.get_data_source')).toBe('Get data source');
    expect(eventLabel('ai.decisions.create_decision')).toBe('Create decision');
    expect(eventLabel('get_0bbf151e-17a0')).toBe('get_0bbf151e-17a0');
    expect(eventLabel(undefined)).toBe('');
  });
});
