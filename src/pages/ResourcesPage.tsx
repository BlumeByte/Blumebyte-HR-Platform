import { PlayCircle } from 'lucide-react';
import { MarketingShell } from '../components/marketing/ProductPage';
import { CheckList, Container, CtaBand, Eyebrow, Faq, PhotoFrame, Section, SectionIntro } from '../components/marketing/kit';

const GUIDES = [
  {
    tag: 'Onboarding',
    title: 'A first-week checklist for new hires',
    intro: 'The first five days decide whether a new employee feels welcome or wonders if they made a mistake. Use this list to make sure nothing depends on memory.',
    points: [
      'Before day one: send the contract, ask for ID and bank details, and confirm start time and location.',
      'Prepare equipment and accounts the day before, not the morning of.',
      'Assign a buddy who is not their manager, someone they can ask “small” questions.',
      'Book a 30-minute check-in with the manager on day one and again on day five.',
      'Give them one small, real task to finish in the first week.',
    ],
  },
  {
    tag: 'Time off',
    title: 'How to write a clear leave policy',
    intro: 'Most leave disputes come from policies that are vague about how leave is earned, requested and approved. A good policy answers these questions in plain language.',
    points: [
      'Which leave types you offer (annual, sick, maternity, paternity, compassionate, study) and how many days each.',
      'Whether leave is earned monthly or granted at the start of the year, and what happens to unused days.',
      'How much notice employees should give, and who approves requests.',
      'How weekends and public holidays are counted.',
      'What evidence is needed for sick leave, and after how many days.',
    ],
  },
  {
    tag: 'Performance',
    title: 'Running a review cycle that actually finishes',
    intro: 'Review cycles fail when they are too long, start too late or have no deadline. Keep yours short and predictable.',
    points: [
      'Announce dates two weeks ahead and keep the cycle to three weeks or less.',
      'Ask for a short self review first, so the manager starts from the employee’s view.',
      'Limit forms to a few questions about goals, strengths and one area to improve.',
      'Hold the conversation before sharing a written rating.',
      'Agree two or three goals for the next period before closing the review.',
    ],
  },
  {
    tag: 'Payroll',
    title: 'A month-end payroll checklist',
    intro: 'Payroll errors damage trust quickly. A consistent checklist before each run catches most of them.',
    points: [
      'Confirm new joiners, leavers and anyone returning from unpaid leave.',
      'Check that all overtime and expense claims have been approved.',
      'Review any salary or allowance changes made this month.',
      'Compare total net pay with last month and investigate large differences.',
      'Publish payslips on the same day salaries are paid.',
    ],
  },
];

const GLOSSARY = [
  { q: 'Attrition', a: 'The gradual reduction of a workforce as people leave and are not replaced. Often confused with turnover, which counts all departures whether or not the role is refilled.' },
  { q: 'Employee self-service (ESS)', a: 'Tools that let employees view and update their own information, such as leave balances, payslips and contact details, without asking HR.' },
  { q: 'Gross pay vs. net pay', a: 'Gross pay is total earnings before deductions. Net pay, or take-home pay, is what the employee receives after tax, pension contributions and other deductions.' },
  { q: 'Headcount', a: 'The number of people employed at a point in time. It is usually reported by department, location or employment type.' },
  { q: 'Offboarding', a: 'The process of managing an employee’s exit: returning equipment, removing system access, settling final pay and handing over work.' },
  { q: 'Pay band', a: 'The minimum and maximum salary for a role or grade. Bands help keep pay fair and consistent across teams.' },
  { q: 'Probation period', a: 'An initial employment period, often three to six months, during which both employer and employee confirm the role is a good fit.' },
  { q: 'Pulse survey', a: 'A short, frequent survey, usually five questions or fewer, used to track how employees feel over time.' },
  { q: 'Turnover rate', a: 'The percentage of employees who leave during a period. A common formula is leavers ÷ average headcount × 100.' },
  { q: '360° feedback', a: 'A review method that collects feedback from a person’s manager, peers and direct reports, not just their manager.' },
];

export default function ResourcesPage() {
  return (
    <MarketingShell title="Resources">
      <section className="bb-tone-cream pt-14 pb-24 md:pt-20 md:pb-28">
        <Container className="grid items-center gap-14 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <Eyebrow>Resource library</Eyebrow>
            <h1 className="bb-display text-4xl sm:text-5xl lg:text-[3.4rem] leading-[1.06]">Practical HR guidance for growing teams.</h1>
            <p className="mt-6 max-w-xl text-lg md:text-xl bb-muted leading-relaxed">Checklists, plain-language definitions and video walkthroughs to help you run HR well, whether or not you use Blumebyte.</p>
          </div>
          <PhotoFrame img="windowDesk" alt="HR team reviewing documents together" aspect="aspect-[5/4]" eager />
        </Container>
      </section>

      <Section tone="white">
        <Container>
          <SectionIntro eyebrow="Guides & checklists" title="Start with the basics, done well." />
          <div className="grid gap-6 md:grid-cols-2">
            {GUIDES.map(g => (
              <article key={g.title} className="bb-card p-8">
                <Eyebrow>{g.tag}</Eyebrow>
                <h3 className="bb-display text-2xl leading-snug">{g.title}</h3>
                <p className="mt-4 bb-muted leading-relaxed">{g.intro}</p>
                <CheckList items={g.points} className="mt-6 text-[15px]" />
              </article>
            ))}
          </div>
        </Container>
      </Section>

      <Section tone="sage">
        <Container className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <SectionIntro eyebrow="HR glossary" title="HR terms, in plain language." body="Quick definitions of terms you’ll see in HR conversations and in Blumebyte reports." />
          <Faq items={GLOSSARY} />
        </Container>
      </Section>

      <Section tone="forest">
        <Container className="grid items-center gap-10 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <Eyebrow>Video tutorials</Eyebrow>
            <h2 className="bb-display text-3xl md:text-[2.5rem] leading-[1.12]">Learn Blumebyte step by step.</h2>
            <p className="mt-5 text-lg bb-muted leading-relaxed max-w-xl">Short walkthroughs on setting up your company, inviting employees, approving leave and more.</p>
          </div>
          <div className="lg:text-right">
            <a href="https://www.youtube.com/@BlumeByte" target="_blank" rel="noreferrer" className="bb-btn bb-btn-light"><PlayCircle className="h-5 w-5" /> Watch on YouTube</a>
          </div>
        </Container>
      </Section>

      <CtaBand />
    </MarketingShell>
  );
}
