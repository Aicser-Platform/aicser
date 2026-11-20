import type { JSONContent } from '@tiptap/react';
import type { DocumentBody } from './model';

/** Starting points for a new document: structure and prompts, no made-up content to delete. */

const text = (t: string, marks?: JSONContent['marks']): JSONContent => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const p = (t = ''): JSONContent => ({ type: 'paragraph', content: t ? [text(t)] : undefined });
const styled = (style: 'title' | 'subtitle', t: string): JSONContent => ({ type: 'paragraph', attrs: { blockStyle: style }, content: [text(t)] });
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
  make: () => { title: string; body: DocumentBody };
}

export const DOC_TEMPLATES: DocTemplate[] = [
  {
    key: 'report',
    name: 'Report',
    description: 'Title, contents, summary, findings and recommendations',
    make: () => ({
      title: 'Report',
      body: {
        page,
        content: doc(
          styled('title', 'Report title'),
          styled('subtitle', 'Prepared for … · Date'),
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
];
