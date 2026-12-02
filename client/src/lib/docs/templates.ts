import type { JSONContent } from '@tiptap/react';
import type { DocumentBody } from './model';
import { newFieldId, today, type FieldAttrs, type FieldKind } from './smartField';

/** Starting points for a new document: structure and prompts, no made-up content to delete. */

const text = (t: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const p = (t = ''): JSONContent => ({ type: 'paragraph', content: t ? [text(t)] : undefined });
const styled = (style: 'title' | 'subtitle', ...parts: (string | JSONContent)[]): JSONContent => ({ type: 'paragraph', attrs: { blockStyle: style }, content: parts.map((x) => (typeof x === 'string' ? text(x) : x)) });
/** Fields: a value typed once and shown everywhere it is used, today's date, a place to sign. */
const field = (attrs: Partial<FieldAttrs> & { kind: FieldKind }): JSONContent => ({ type: 'smartField', attrs: { id: null, label: '', value: '', mark: null, email: null, ...attrs } });
const para = (...parts: (string | JSONContent)[]): JSONContent => ({ type: 'paragraph', content: parts.map((x) => (typeof x === 'string' ? text(x) : x)) });
const value = (label: string): JSONContent => field({ kind: 'variable', label });
const dated = (): JSONContent => field({ kind: 'date', value: today() });
const signHere = (label: string): JSONContent => field({ kind: 'signature', id: newFieldId(), label, mark: 'sign' });
const signatures = (...parties: string[]): JSONContent => ({
  type: 'table',
  content: [
    { type: 'tableRow', content: parties.map((c) => ({ type: 'tableHeader', content: [p(c)] })) },
    { type: 'tableRow', content: parties.map((c) => ({ type: 'tableCell', content: [{ type: 'paragraph', content: [signHere(c)] }] })) },
    { type: 'tableRow', content: parties.map(() => ({ type: 'tableCell', content: [p('Name and title:')] })) },
  ],
});
const h = (level: number, t: string): JSONContent => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const bullets = (items: string[]): JSONContent => ({
  type: 'bulletList',
  content: items.map((i) => ({ type: 'listItem', content: [p(i)] })),
});
const tasks = (items: string[]): JSONContent => ({
  type: 'taskList',
  content: items.map((i) => ({ type: 'taskItem', attrs: { checked: false }, content: [p(i)] })),
});
const table = (head: string[], rows = 2): JSONContent => ({
  type: 'table',
  content: [
    { type: 'tableRow', content: head.map((c) => ({ type: 'tableHeader', content: [p(c)] })) },
    ...Array.from({ length: rows }, () => ({ type: 'tableRow', content: head.map(() => ({ type: 'tableCell', content: [p()] })) })),
  ],
});
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content });
const page = { size: 'a4' as const, margins: 'normal' as const, orientation: 'portrait' as const };

export interface DocTemplate {
  key: string;
  name: string;
  description: string;
  /** Shown under this heading in "Start from" (business documents first). */
  group?: string;
  make: () => { title: string; body: DocumentBody };
}

export const DOC_TEMPLATES: DocTemplate[] = [
  {
    key: 'report',
    group: 'General',
    name: 'Report',
    description: 'Title, contents, summary, findings and recommendations',
    make: () => ({
      title: 'Report',
      body: {
        page,
        content: doc(
          styled('title', 'Report title'),
          styled('subtitle', 'Prepared for ', value('Prepared for'), ' · ', dated()),
          { type: 'tableOfContents', attrs: { maxLevel: 2 } },
          h(1, 'Summary'),
          p('The answer in two or three sentences: what you found and what you recommend.'),
          h(1, 'Background'),
          p('The question this report answers, and why it matters now.'),
          h(1, 'Findings'),
          h(2, 'First finding'),
          p('What the data shows, with the evidence. Insert a live chart from Aicser where it helps.'),
          h(1, 'Recommendations'),
          bullets(['What should happen next, who does it, by when.']),
          h(1, 'Appendix'),
          p('Method, sources and definitions.')
        ),
      },
    }),
  },
  {
    key: 'meeting',
    group: 'General',
    name: 'Meeting notes',
    description: 'Attendees, agenda, decisions and action items',
    make: () => ({
      title: 'Meeting notes',
      body: {
        page,
        content: doc(
          styled('title', 'Meeting notes'),
          styled('subtitle', 'Date · Location or call link'),
          h(2, 'Attendees'),
          bullets(['']),
          h(2, 'Agenda'),
          { type: 'orderedList', content: [{ type: 'listItem', content: [p('')] }] },
          h(2, 'Decisions'),
          bullets(['']),
          h(2, 'Action items'),
          tasks(['Owner — task — due date'])
        ),
      },
    }),
  },
  {
    key: 'brief',
    group: 'General',
    name: 'Project brief',
    description: 'Goal, scope, timeline, risks and owners',
    make: () => ({
      title: 'Project brief',
      body: {
        page,
        content: doc(
          styled('title', 'Project name'),
          styled('subtitle', 'Owner · Status · Last updated'),
          h(1, 'Goal'),
          p('The outcome, and how you will measure it.'),
          h(1, 'Scope'),
          h(2, 'In scope'),
          bullets(['']),
          h(2, 'Out of scope'),
          bullets(['']),
          h(1, 'Timeline'),
          table(['Milestone', 'Date', 'Owner']),
          h(1, 'Risks'),
          table(['Risk', 'Likelihood', 'Mitigation'])
        ),
      },
    }),
  },
  {
    key: 'letter',
    group: 'General',
    name: 'Letter',
    description: 'Sender, recipient, date, greeting and sign-off',
    make: () => ({
      title: 'Letter',
      body: {
        page,
        content: doc(
          p('Your name'),
          p('Street · City · Phone · Email'),
          p(),
          p('Date'),
          p(),
          p('Recipient name'),
          p('Title, Company'),
          p('Street · City'),
          p(),
          p('Dear …,'),
          p('Start with a sentence that says why you are writing. Keep paragraphs short and specific.'),
          p('Close with what you would like to happen next.'),
          p(),
          p('Sincerely,'),
          p(),
          p('Your name')
        ),
      },
    }),
  },
  {
    key: 'resume',
    group: 'General',
    name: 'Résumé',
    description: 'Experience, education and skills',
    make: () => ({
      title: 'Résumé',
      body: {
        page,
        content: doc(
          styled('title', 'Your name'),
          styled('subtitle', 'Role · Email · Phone · City'),
          h(2, 'Experience'),
          h(3, 'Role, Company'),
          p('Dates'),
          bullets(['What you achieved, with numbers where you can.']),
          h(2, 'Education'),
          p('Degree, School · Year'),
          h(2, 'Skills'),
          p('')
        ),
      },
    }),
  },
  // ── Business documents: the sections each normally carries, with prompts — no made-up figures. ──
  {
    key: 'quote',
    group: 'Business documents',
    name: 'Quote',
    description: 'Line items, totals, validity and how to accept',
    make: () => ({
      title: 'Quote',
      body: {
        page,
        content: doc(
          styled('title', 'Quote'),
          styled('subtitle', 'Quote no. ', value('Quote number'), ' · ', dated(), ' · Valid until ', value('Valid until')),
          table(['From', 'To'], 1),
          h(2, 'What you get'),
          table(['Item', 'Description', 'Qty', 'Unit price', 'Amount'], 3),
          table(['', 'Amount'], 3),
          p('Subtotal, tax (rate and amount) and total go in the rows above.'),
          h(2, 'Terms'),
          bullets(['Prices are valid until the date above.', 'Payment terms: e.g. 50% on acceptance, 50% on delivery.', 'Delivery or start date once accepted.']),
          h(2, 'To accept'),
          p('Sign and date below, or reply with the quote number.'),
          signatures('Accepted by')
        ),
      },
    }),
  },
  {
    key: 'invoice',
    group: 'Business documents',
    name: 'Invoice',
    description: 'Seller and buyer details, lines, tax, total and how to pay',
    make: () => ({
      title: 'Invoice',
      body: {
        page,
        content: doc(
          styled('title', 'Invoice'),
          styled('subtitle', 'Invoice no. · Issue date · Due date · PO number'),
          table(['From (name, address, tax ID)', 'Bill to (name, address, tax ID)'], 1),
          table(['Item', 'Description', 'Qty', 'Unit price', 'Tax', 'Amount'], 3),
          table(['', 'Amount'], 3),
          p('Subtotal, tax and total due go in the rows above; state the currency.'),
          h(2, 'How to pay'),
          table(['Bank', 'Account name', 'Account no. / IBAN', 'Reference'], 1),
          p('Please quote the invoice number with your payment. Late payment terms, if any.')
        ),
      },
    }),
  },
  {
    key: 'proposal',
    group: 'Business documents',
    name: 'Proposal',
    description: 'Their situation, your approach, deliverables, timeline, price',
    make: () => ({
      title: 'Proposal',
      body: {
        page,
        content: doc(
          styled('title', 'Proposal for ', value('Client name')),
          styled('subtitle', 'Prepared by ', value('Prepared by'), ' · ', dated(), ' · Valid until ', value('Valid until')),
          h(1, 'Summary'),
          p('In three sentences: their goal, what you will do, and the result they can expect.'),
          h(1, 'Their situation'),
          p('What they told you: the problem, what it costs them, and why now.'),
          h(1, 'Approach'),
          bullets(['Step one and why', 'Step two and why']),
          h(1, 'Deliverables'),
          table(['Deliverable', 'Description', 'Acceptance'], 3),
          h(1, 'Timeline'),
          table(['Phase', 'Dates', 'Milestone'], 3),
          h(1, 'Investment'),
          table(['Option', 'Includes', 'Price'], 2),
          h(1, 'Why us'),
          p('Relevant results and references.'),
          h(1, 'Next steps'),
          tasks(['Review and questions', 'Sign the agreement', 'Kick-off'])
        ),
      },
    }),
  },
  {
    key: 'contract',
    group: 'Business documents',
    name: 'Service agreement',
    description: 'Parties, services, fees, term, IP, confidentiality, liability',
    make: () => ({
      title: 'Service agreement',
      body: {
        page,
        content: doc(
          styled('title', 'Service agreement'),
          styled('subtitle', 'A starting structure — have it reviewed for your jurisdiction before signing.'),
          para('This agreement is made on ', dated(), ' between ', value('Provider'), ' and ', value('Client'), '.'),
          h(2, '1. Services'),
          p('What the Provider will do, as set out in the statement of work (schedule A).'),
          h(2, '2. Fees and payment'),
          p('Fees, invoicing schedule, payment terms in days, currency and late-payment terms.'),
          h(2, '3. Term and termination'),
          p('Start date, length, renewal, and how either party may end it (notice period, for cause).'),
          h(2, '4. Client responsibilities'),
          p('Access, information and decisions the Client provides, and by when.'),
          h(2, '5. Intellectual property'),
          p('Who owns what is created, and the licence to what each party already owns.'),
          h(2, '6. Confidentiality'),
          p('What is confidential, how it is protected, and for how long.'),
          h(2, '7. Data protection'),
          p('Personal data handled, the roles of each party, and where it is processed.'),
          h(2, '8. Warranties and liability'),
          p('What each party promises, and the cap on and exclusions from liability.'),
          h(2, '9. General'),
          p('Governing law, disputes, notices, assignment, entire agreement.'),
          h(2, 'Signatures'),
          signatures('First party', 'Second party')
        ),
      },
    }),
  },
  {
    key: 'sow',
    group: 'Business documents',
    name: 'Statement of work',
    description: 'Objectives, scope, deliverables, milestones, acceptance',
    make: () => ({
      title: 'Statement of work',
      body: {
        page,
        content: doc(
          styled('title', 'Statement of work'),
          styled('subtitle', 'Project · Client · Under agreement dated …'),
          h(1, 'Objectives'),
          p('What the work is for, and how success is measured.'),
          h(1, 'Scope'),
          h(2, 'In scope'),
          bullets(['']),
          h(2, 'Out of scope'),
          bullets(['']),
          h(1, 'Deliverables and acceptance'),
          table(['Deliverable', 'Acceptance criteria', 'Due'], 3),
          h(1, 'Milestones and payments'),
          table(['Milestone', 'Date', 'Payment'], 3),
          h(1, 'Assumptions and dependencies'),
          bullets(['']),
          h(1, 'Change requests'),
          p('How changes are asked for, priced and approved.'),
          h(1, 'Contacts'),
          table(['Role', 'Name', 'Email'], 2)
        ),
      },
    }),
  },
  {
    key: 'formal_contract',
    group: 'Business documents',
    name: 'Contract',
    description: 'Parties, recitals, numbered terms and signature blocks',
    make: () => ({
      title: 'Contract',
      body: {
        page: { ...page, margins: 'narrow' as const },
        content: doc(
          styled('title', 'Contract'),
          styled('subtitle', 'Dated · Between the parties named below'),
          para('This contract is made on ', dated(), ' between ', value('Party A'), ' and ', value('Party B'), '.'),
          h(1, 'Recitals'),
          p('The background both parties agree is true, in a few short sentences.'),
          h(1, '1. Definitions'),
          p('The words this contract uses with a special meaning.'),
          h(1, '2. What each party will do'),
          p('The obligations of each party, written as plainly as the facts allow.'),
          h(1, '3. Term'),
          p('When it starts, how long it lasts, and how it can be ended.'),
          h(1, '4. Price and payment'),
          p('The price, when it is invoiced, and when it is due.'),
          h(1, '5. Confidentiality'),
          p('What must stay private, and for how long.'),
          h(1, '6. Liability'),
          p('What each party is responsible for, and any limit that applies.'),
          h(1, '7. General'),
          p('Governing law, notices, and that this document is the whole agreement.'),
          h(1, 'Signatures'),
          signatures('First party', 'Second party')
        ),
      },
    }),
  },
  {
    key: 'memo',
    group: 'General',
    name: 'Memo',
    description: 'To, from, date, subject and the note itself',
    make: () => ({
      title: 'Memo',
      body: {
        page,
        content: doc(
          styled('title', 'Memo'),
          table(['To', 'From'], 1),
          table(['Date', 'Subject'], 1),
          h(2, 'Note'),
          p('The point in the first sentence. The rest is the detail someone needs to act on it.'),
          h(2, 'Asked of you'),
          bullets([''])
        ),
      },
    }),
  },
];
