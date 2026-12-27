import { describe, expect, it } from 'vitest';
import {
  decodeParametersParam,
  effectiveParameterValues,
  encodeParametersParam,
  parameterProblems,
  readParameters,
  widgetParameterIds,
} from './dashboardParameters';

const config = {
  parameters: [
    { id: 'regions', label: 'Regions', type: 'text', multi: true, options: ['North', 'South'], default: ['North'] },
    { id: 'top_n', type: 'number', default: 10 },
    { id: 'bad name', type: 'text' },
    { id: 'top_n', type: 'text' },
  ],
};

describe('dashboard parameters', () => {
  it('reads valid parameters once each', () => {
    const params = readParameters(config);
    expect(params.map((p) => p.id)).toEqual(['regions', 'top_n']);
    expect(params[1]).toMatchObject({ label: 'top_n', type: 'number', multi: false, default: [10] });
  });

  it('keeps only changed values in the address and reads them back', () => {
    const params = readParameters(config);
    expect(encodeParametersParam(params, { regions: ['North'] })).toBeNull();
    const raw = encodeParametersParam(params, { regions: ['South'], top_n: [10] });
    expect(raw).toBe('{"regions":["South"]}');
    expect(decodeParametersParam(encodeURIComponent(raw!))).toEqual({ regions: ['South'] });
    expect(decodeParametersParam('{"x y":[1]}')).toEqual({});
    expect(effectiveParameterValues(params, { regions: ['South'] })).toEqual({ regions: ['South'], top_n: [10] });
  });

  it('finds the parameters a widget uses', () => {
    expect(widgetParameterIds({ sample_sql: 'SELECT 1 WHERE {{regions: r}} LIMIT {{ top_n }}' })).toEqual([
      'regions',
      'top_n',
    ]);
    expect(widgetParameterIds({ sample_sql: 'SELECT 1' })).toEqual([]);
  });

  it('names problems before saving', () => {
    const problems = parameterProblems([
      { id: 'a b', type: 'text' },
      { id: 'x', type: 'number', min: 5, max: 1 },
      { id: 'x', type: 'text', options: ['A'], default: 'Z' },
    ]);
    expect(problems).toHaveLength(4);
  });
});
