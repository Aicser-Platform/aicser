import { newSlide, type LayoutKind, type PresentationBody, type Slide } from './model';

/**
 * Starting decks: the slides a deck of that kind normally has, each with its title and — in the
 * speaker notes — what belongs on it. Nothing invented on the slides themselves, so there is nothing
 * to delete; Ask Aicser can fill them from your data.
 */
type Outline = { layout: LayoutKind; title: string; notes: string; subtitle?: string }[];

export interface SlideTemplate {
  key: string;
  name: string;
  description: string;
  group?: string;
  make: () => { title: string; body: PresentationBody; meta: Record<string, unknown> };
}

function build(title: string, outline: Outline): { title: string; body: PresentationBody; meta: Record<string, unknown> } {
  const slides: Slide[] = outline.map((s) => {
    const slide = newSlide(s.layout);
    slide.notes = s.notes;
    slide.elements = slide.elements.map((el) =>
      el.placeholder === 'title' ? { ...el, text: s.title } : el.placeholder === 'subtitle' && s.subtitle ? { ...el, text: s.subtitle } : el);
    return slide;
  });
  return { title, body: { themeId: 'office', slides }, meta: { slides: slides.length } };
}

const deck = (key: string, name: string, description: string, outline: Outline): SlideTemplate => ({
  key, name, description, group: 'Decks', make: () => build(name, outline),
});

export const SLIDE_TEMPLATES: SlideTemplate[] = [
  deck('pitch', 'Pitch deck', 'Problem, solution, market, traction, team and the ask', [
    { layout: 'title', title: 'Company name', subtitle: 'One line on what you do', notes: 'Name, one-line description, your name and date.' },
    { layout: 'title-content', title: 'Problem', notes: 'Who has the problem, how painful and frequent it is, and how they solve it today.' },
    { layout: 'title-content', title: 'Solution', notes: 'What you do and why it is better than today’s way. One screenshot or demo still.' },
    { layout: 'title-content', title: 'Market', notes: 'Who buys and how many: the segment you start with, then the wider market. Cite sources.' },
    { layout: 'title-content', title: 'Business model', notes: 'Who pays, how much, how often; unit economics if you have them.' },
    { layout: 'title-content', title: 'Traction', notes: 'Real numbers only: customers, revenue, growth, retention, pilots.' },
    { layout: 'title-content', title: 'Competition', notes: 'Alternatives customers use and why you win.' },
    { layout: 'two-content', title: 'Team', notes: 'Who does what and why you are the people to do it.' },
    { layout: 'title-content', title: 'The ask', notes: 'How much, what it buys, and the milestones it reaches.' },
  ]),
  deck('qbr', 'Quarterly business review', 'Results against goals, wins, misses and next quarter', [
    { layout: 'title', title: 'Quarterly business review', subtitle: 'Quarter · Team', notes: 'Who is in the room and the decisions you need from them.' },
    { layout: 'title-content', title: 'Summary', notes: 'Three lines: how the quarter went against plan, the biggest win, the biggest risk.' },
    { layout: 'title-content', title: 'Results against goals', notes: 'Each goal with target, actual and the change from last quarter — from your dashboards.' },
    { layout: 'two-content', title: 'Wins and misses', notes: 'What worked and why; what didn’t and what you learned.' },
    { layout: 'title-content', title: 'Customers', notes: 'Retention, expansion, churn and what customers said.' },
    { layout: 'title-content', title: 'Next quarter', notes: 'Goals with targets, owners and the help you need.' },
    { layout: 'title-content', title: 'Decisions needed', notes: 'Each decision, the options and your recommendation.' },
  ]),
  deck('status', 'Project status', 'Status, milestones, risks and decisions needed', [
    { layout: 'title', title: 'Project status', subtitle: 'Project · Date', notes: 'Project name and reporting period.' },
    { layout: 'title-content', title: 'Overall status', notes: 'On track / at risk / off track for scope, time and budget, each with one reason.' },
    { layout: 'title-content', title: 'Milestones', notes: 'Done since last update, and next milestones with dates and owners.' },
    { layout: 'title-content', title: 'Risks and issues', notes: 'Each with likelihood, impact, mitigation and owner.' },
    { layout: 'title-content', title: 'Decisions needed', notes: 'What you need decided, by whom and by when.' },
  ]),
  deck('sales', 'Sales proposal', 'Their goals, your approach, plan, investment and next steps', [
    { layout: 'title', title: 'Proposal for client name', subtitle: 'Prepared by · Date', notes: 'Client name, your company and date.' },
    { layout: 'title-content', title: 'What we heard', notes: 'Their goals and challenges in their own words — confirm you understood.' },
    { layout: 'title-content', title: 'Our approach', notes: 'How you will reach their goal, step by step.' },
    { layout: 'title-content', title: 'What you get', notes: 'Deliverables and how each is accepted.' },
    { layout: 'title-content', title: 'Plan', notes: 'Phases, dates and who does what on both sides.' },
    { layout: 'title-content', title: 'Investment', notes: 'Options and prices; payment terms.' },
    { layout: 'title-content', title: 'Next steps', notes: 'What happens after yes, with dates.' },
  ]),
  deck('training', 'Training session', 'Objectives, agenda, lessons, practice and recap', [
    { layout: 'title', title: 'Session title', subtitle: 'Trainer · Date', notes: 'What participants will be able to do afterwards.' },
    { layout: 'title-content', title: 'Objectives', notes: 'Three things people will be able to do by the end.' },
    { layout: 'title-content', title: 'Agenda', notes: 'Sections with times.' },
    { layout: 'section', title: 'Lesson 1', notes: 'One idea per lesson.' },
    { layout: 'title-content', title: 'Practice', notes: 'An exercise that uses what was just learned.' },
    { layout: 'title-content', title: 'Recap and questions', notes: 'The key points and where to get help.' },
  ]),
];
