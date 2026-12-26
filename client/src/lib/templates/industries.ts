// Copied from aicser-desktop packages/shared/src/templates/industries.ts (same templates on desktop and web; keep in step).
// Start from your kind of business: each template is a built-in sample domain (its tables) plus questions written
// for that business, answerable from those tables. Nothing else: no separate data, no dashboards stored here (the
// last question asks Aicser to make one). Pure, shared by the desktop and (as a copy) the web.

export interface IndustryTemplate {
  id: string;
  /** What the person picks: their kind of business, in their words. */
  label: string;
  /** The sample domain whose tables it loads (`add_local_sample` / the server's sample data). */
  domain: string;
  /** Three first questions, in the order a new owner would ask them. */
  questions: [string, string, string];
  /** Asks Aicser to build a dashboard from the same numbers. */
  dashboard: string;
}

export const INDUSTRY_TEMPLATES: IndustryTemplate[] = [
  {
    id: 'shop',
    label: 'Shop or online store',
    domain: 'ecommerce',
    questions: [
      'What were total sales each month?',
      'Which product categories sell the most?',
      'Which countries do my best customers come from?',
    ],
    dashboard: 'Make a sales dashboard: monthly sales, top categories and orders by status',
  },
  {
    id: 'stores',
    label: 'Stores and stock',
    domain: 'retail_supply_chain',
    questions: [
      'Which products are below their reorder point?',
      'Which carrier is late most often?',
      'What does freight cost each month?',
    ],
    dashboard: 'Make a stock dashboard: items to reorder, late shipments by carrier and freight cost by month',
  },
  {
    id: 'clinic',
    label: 'Clinic',
    domain: 'healthcare',
    questions: [
      'How many visits were there each month, by visit type?',
      'Which department has the longest waits?',
      'What is the average cost per visit in each department?',
    ],
    dashboard: 'Make a clinic dashboard: monthly visits, waiting times by department and cost per visit',
  },
  {
    id: 'school',
    label: 'School',
    domain: 'education',
    questions: [
      'What is the average score in each subject?',
      'Which grade level has the lowest attendance?',
      'How have scores changed from term to term?',
    ],
    dashboard: 'Make a school dashboard: scores by subject, attendance by grade and scores by term',
  },
  {
    id: 'hotel',
    label: 'Hotel or guesthouse',
    domain: 'hospitality',
    questions: [
      'How many nights were booked each month?',
      'Which booking channel brings the most revenue?',
      'Which hotels have the most cancellations?',
    ],
    dashboard: 'Make a bookings dashboard: nights by month, revenue by channel and cancellations by hotel',
  },
  {
    id: 'finance',
    label: 'Finance and accounts',
    domain: 'accounting',
    questions: [
      'How much was spent each month, by account type?',
      'Which cost center spends the most?',
      'What are the biggest kinds of spending?',
    ],
    dashboard: 'Make a finance dashboard: monthly amounts by account type, spending by cost center and top costs',
  },
  {
    id: 'ngo',
    label: 'NGO or charity',
    domain: 'ngo_impact',
    questions: [
      'How much was donated each month, by donor type?',
      'Which programs improve the most lives?',
      'How is the budget split across focus areas?',
    ],
    dashboard: 'Make an impact dashboard: donations by month, outcomes by program and budget by focus area',
  },
];

export const industryTemplate = (id: string | null | undefined): IndustryTemplate | null =>
  INDUSTRY_TEMPLATES.find((t) => t.id === id) ?? null;

/** The business whose sample is this domain (a cloud sample source names its domain). */
export const industryForDomain = (domain: string | null | undefined): IndustryTemplate | null =>
  INDUSTRY_TEMPLATES.find((t) => t.domain === domain) ?? null;

/** Sample tables on this computer are named `sample_<domain>_<table>` (Rust `local_data::sample`, built in DuckDB). */
export const isSampleTable = (name: string): boolean => /^sample_/i.test(name);
const domainOf = (name: string): string | null =>
  INDUSTRY_TEMPLATES.find((t) => name.toLowerCase().startsWith(`sample_${t.domain}_`))?.domain ?? null;

/**
 * The starter questions to offer, read from the data itself:
 *  - a cloud sample source (`sample_duckdb`, the server's DuckDB demo) names its domain: that business's questions;
 *  - on this computer, the person's own tables come first as soon as there are any (never more questions about the
 *    sample); before that, the business whose sample tables are there (the chosen one when several are).
 * `fallback` builds questions from tables (`lib/ai/suggestions` `starterQuestions`).
 */
export function questionsToOffer<T extends { name: string }>(
  tables: T[],
  fallback: (tables: T[]) => string[],
  options: { chosen?: IndustryTemplate | null; sampleDomain?: string | null } = {}
): string[] {
  const offer = (t: IndustryTemplate) => [...t.questions, t.dashboard];
  if (options.sampleDomain !== undefined && options.sampleDomain !== null) {
    const t = industryForDomain(options.sampleDomain);
    return t ? offer(t) : fallback(tables);
  }
  const own = tables.filter((t) => !isSampleTable(t.name));
  if (own.length) return fallback(own);
  const present = new Set(tables.map((t) => domainOf(t.name)).filter((d): d is string => d !== null));
  const domain = options.chosen && present.has(options.chosen.domain) ? options.chosen.domain : [...present][0];
  const t = present.size > 0 ? industryForDomain(domain) : null;
  return t ? offer(t) : fallback(tables);
}
