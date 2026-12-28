import { describe, expect, it } from 'vitest';
import { INDUSTRY_TEMPLATES, industryTemplate, questionsToOffer } from './industries';

const fallback = (tables: { name: string }[]) => tables.map((t) => `About ${t.name}`);
const shop = industryTemplate('shop')!;
const clinic = industryTemplate('clinic')!;
const all = (t: typeof shop) => [...t.questions, t.dashboard];

describe('industry templates', () => {
  it('each has a unique id and domain, three questions and a dashboard request', () => {
    expect(new Set(INDUSTRY_TEMPLATES.map((t) => t.id)).size).toBe(INDUSTRY_TEMPLATES.length);
    expect(new Set(INDUSTRY_TEMPLATES.map((t) => t.domain)).size).toBe(INDUSTRY_TEMPLATES.length);
    for (const t of INDUSTRY_TEMPLATES) {
      expect(t.questions).toHaveLength(3);
      expect(t.dashboard).toMatch(/^Make an? .+ dashboard/);
    }
  });

  it('this computer: the business whose sample tables are there, even if none was chosen', () => {
    expect(questionsToOffer([{ name: 'sample_ecommerce_orders' }], fallback)).toEqual(all(shop));
  });

  it('this computer: the chosen business wins when several samples are there', () => {
    const tables = [{ name: 'sample_ecommerce_orders' }, { name: 'sample_healthcare_visits' }];
    expect(questionsToOffer(tables, fallback, { chosen: clinic })).toEqual(all(clinic));
  });

  it('switches to the person’s own data as soon as there is any', () => {
    const tables = [{ name: 'sample_ecommerce_orders' }, { name: 'my_sales' }];
    expect(questionsToOffer(tables, fallback, { chosen: shop })).toEqual(['About my_sales']);
  });

  it('cloud: a sample source names its domain; other sources build questions from their tables', () => {
    expect(questionsToOffer([{ name: 'visits' }], fallback, { sampleDomain: 'healthcare' })).toEqual(all(clinic));
    expect(questionsToOffer([{ name: 'loans' }], fallback, { sampleDomain: 'banking' })).toEqual(['About loans']);
    expect(questionsToOffer([{ name: 'orders' }], fallback, { sampleDomain: null })).toEqual(['About orders']);
  });
});
