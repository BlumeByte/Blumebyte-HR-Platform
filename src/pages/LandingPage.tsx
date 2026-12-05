import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, ShieldCheck, Smartphone, Wallet } from 'lucide-react';
const HomepageChatAgent = lazy(() => import('../components/HomepageChatAgent').then(m => ({ default: m.HomepageChatAgent })));
import { MarketingShell } from '../components/marketing/ProductPage';
import {
  CheckList, Container, CtaBand, Eyebrow, Faq, PhotoFrame, PHOTOS, photo, PREVIEWS, PrimaryCta, RoleColumns,
  SecondaryCta, Section, SectionIntro, TextLink, type PhotoKey, type PreviewKey,
} from '../components/marketing/kit';
import { LANDING_PRICING_ANNUAL_PRICE, LANDING_PRICING_MONTHLY_PRICE } from '../lib/developer-config';

const TOUR: { id: string; label: string; title: string; body: string; bullets: string[]; preview: PreviewKey; to: string }[] = [
  { id: 'people', label: 'People', title: 'Every employee record, in one place.', body: 'Profiles, job details, documents, emergency contacts and history. Organised by department, searchable in seconds and protected by role-based access.', bullets: ['Employee profiles and documents', 'Departments and org chart', 'Employees update their own details'], preview: 'people', to: '/platform-overview' },
  { id: 'time', label: 'Time off', title: 'Leave requests in a few taps.', body: 'Employees see their balance and request time off. Managers approve from one queue, and the team calendar updates on its own.', bullets: ['Leave balances and policies', 'One-click approvals', 'Team calendar'], preview: 'timeOff', to: '/time-attendance' },
  { id: 'attendance', label: 'Attendance', title: 'Clock-ins you can rely on.', body: 'Staff clock in from any device, and timesheets and overtime are ready for review at the end of the week.', bullets: ['Web and mobile clock-in', 'Timesheets and overtime', 'Working hours per company'], preview: 'timesheet', to: '/time-attendance' },
  { id: 'payroll', label: 'Payroll', title: 'Pay runs built from real data.', body: 'Hours, leave, allowances and approved expenses flow into payroll, so you review one summary instead of five spreadsheets.', bullets: ['Local currency support', 'Tax and pay grade settings', 'Self-service payslips'], preview: 'payroll', to: '/payroll' },
  { id: 'hiring', label: 'Hiring', title: 'From job post to first day.', body: 'Publish roles to the Blumebyte job board, track candidates through each stage and start onboarding the moment they accept.', bullets: ['Public job board', 'Candidate pipeline', 'Onboarding checklists'], preview: 'hiring', to: '/applicant-tracking' },
  { id: 'performance', label: 'Performance', title: 'Reviews that help people grow.', body: 'Goals, self reviews, manager reviews and 360° feedback, with reminders so cycles actually finish.', bullets: ['Goals and progress', 'Review cycles', 'Feedback and training'], preview: 'review', to: '/performance-management' },
];

const INDUSTRIES: { name: string; slug: string; img: PhotoKey; body: string }[] = [
  { name: 'Healthcare', slug: 'healthcare', img: 'clinic', body: 'Shift-based teams, licences and leave cover.' },
  { name: 'Education', slug: 'education', img: 'classroom', body: 'Staff records and leave across terms and campuses.' },
  { name: 'Construction', slug: 'construction', img: 'construction', body: 'Site attendance and overtime for field crews.' },
  { name: 'Technology', slug: 'technology', img: 'devPair', body: 'Fast hiring and growth plans for scaling teams.' },
];

const FAQS = [
  { q: 'How long does it take to set up Blumebyte?', a: 'Most companies create their account, add departments and invite their first employees in a single afternoon. You can import employee details and add more modules as you go.' },
  { q: 'Is Blumebyte suitable for small businesses?', a: 'Yes. Pricing is per employee, so a 10-person company pays for 10 people. The same system grows with you as you add teams and locations.' },
  { q: 'Can employees use it on their phones?', a: 'Yes. Blumebyte works in any modern browser, so employees can clock in, request leave and view payslips from their phone without installing anything.' },
  { q: 'Is our data secure?', a: 'Access is based on each person’s role, accounts can be protected with two-factor authentication, and important actions are recorded in an audit log. Each company’s data is kept separate from every other company’s.' },
  { q: 'Which currencies do you support?', a: 'Choose the Ghanaian cedi, Nigerian naira, Kenyan shilling, South African rand, US dollar and many more, or set a custom currency for your company.' },
];

function ProductTour() {
  const [active, setActive] = useState(TOUR[0].id);
  const item = TOUR.find(t => t.id === active)!;
  const Preview = PREVIEWS[item.preview];
  return (
    <div>
      <div role="tablist" aria-label="Blumebyte features" className="mb-10 flex flex-wrap gap-2">
        {TOUR.map(t => (
          <button key={t.id} role="tab" aria-selected={t.id === active} aria-controls="tour-panel" onClick={() => setActive(t.id)}
            className={`rounded-full px-5 py-2.5 text-sm font-semibold transition-colors ${t.id === active ? 'bg-[var(--bb-forest)] text-white' : 'bg-[var(--bb-surface)] border border-[var(--bb-line)] hover:border-[var(--bb-leaf)]'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div id="tour-panel" role="tabpanel" className="grid items-center gap-12 lg:grid-cols-2">
        <div>
          <h3 className="bb-display text-2xl md:text-[2.1rem] leading-tight">{item.title}</h3>
          <p className="mt-5 text-lg bb-muted leading-relaxed">{item.body}</p>
          <CheckList items={item.bullets} className="mt-7" />
          <div className="mt-8"><TextLink to={item.to}>Explore {item.label.toLowerCase()}</TextLink></div>
        </div>
        <div className="bb-preview-stage"><Preview /></div>
      </div>
    </div>
  );
}

export default function LandingPage() {
  return (
    <MarketingShell>
      {/* Hero */}
      <section className="bb-tone-cream pt-14 pb-28 md:pt-20 md:pb-36">
        <Container className="grid items-center gap-14 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <Eyebrow>HR software for growing African businesses</Eyebrow>
            <h1 className="bb-display text-[2.6rem] sm:text-6xl lg:text-[4.1rem] leading-[1.04]">Spend less time on HR admin and more time with your people.</h1>
            <p className="mt-7 max-w-xl text-lg md:text-xl bb-muted leading-relaxed">
              Blumebyte brings employee records, leave, attendance, payroll, hiring and performance into one simple system that your HR team, managers and employees will actually use.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <PrimaryCta />
              <SecondaryCta to="/platform-overview">Take the product tour</SecondaryCta>
            </div>
            <p className="mt-6 text-sm bb-muted">Pay per employee · No setup fees · Works on any phone or computer</p>
          </div>
          <PhotoFrame img="windowDesk" alt="HR manager reviewing a leave request with a colleague" eager className="ml-4 sm:ml-12">
            {(() => { const C = PREVIEWS.timeOff; return <C />; })()}
          </PhotoFrame>
        </Container>
      </section>

      {/* Value strip */}
      <section className="border-y border-[var(--bb-line)] bg-[var(--bb-surface)]">
        <Container className="grid gap-8 py-10 md:grid-cols-3">
          {[
            { icon: Wallet, title: 'Your currency, your way', body: 'Run Blumebyte in cedis, naira, shillings, rand, dollars and more.' },
            { icon: Smartphone, title: 'Mobile-friendly for every employee', body: 'Clock in, request leave and view payslips from any phone.' },
            { icon: ShieldCheck, title: 'Secure by default', body: 'Role-based access, two-factor sign-in and full audit logs.' },
          ].map(v => (
            <div key={v.title} className="flex gap-4">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--bb-sage)] text-[var(--bb-leaf)]"><v.icon className="h-5 w-5" /></span>
              <div><p className="font-semibold">{v.title}</p><p className="mt-1 text-sm bb-muted leading-relaxed">{v.body}</p></div>
            </div>
          ))}
        </Container>
      </section>

      {/* Product tour */}
      <Section tone="white">
        <Container>
          <SectionIntro eyebrow="One system, everything connected" title="Everything HR needs, without stitching tools together." body="Each part of Blumebyte shares the same employee record, so a new hire, a leave request or a pay change only has to be entered once." />
          <ProductTour />
        </Container>
      </Section>

      {/* Story band */}
      <section className="bb-tone-forest">
        <div className="grid lg:grid-cols-2">
          <img src={photo(PHOTOS.teamTable, 1600)} alt="A team meeting around a table in a bright office" loading="lazy" className="h-full min-h-[340px] w-full object-cover" />
          <div className="px-6 py-16 sm:px-12 lg:px-20 lg:py-24 flex flex-col justify-center">
            <Eyebrow>Why teams switch to Blumebyte</Eyebrow>
            <h2 className="bb-display text-3xl md:text-[2.6rem] leading-[1.12]">HR shouldn’t live in spreadsheets, WhatsApp threads and paper files.</h2>
            <p className="mt-6 text-lg bb-muted leading-relaxed">When people data is scattered, every leave request becomes a phone call and every payroll run becomes a project. Blumebyte gives everyone one place to find answers, so HR can focus on hiring well, developing people and building a place they want to stay.</p>
            <div className="mt-10 grid gap-6 sm:grid-cols-3">
              {[['Hours back', 'Less time collecting forms and chasing approvals.'], ['Fewer errors', 'Data entered once, used everywhere.'], ['Happier staff', 'Answers in self-service, not in HR’s inbox.']].map(([t, b]) => (
                <div key={t} className="border-t border-white/25 pt-4"><p className="font-semibold text-[var(--bb-sun)]">{t}</p><p className="mt-2 text-sm bb-muted">{b}</p></div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Roles */}
      <Section tone="sage">
        <Container>
          <SectionIntro eyebrow="Built for the whole company" title="Something useful for everyone, not just HR." />
          <RoleColumns items={[
            { role: 'HR teams', title: 'Run HR from one dashboard', body: 'Manage people, approvals, payroll inputs and reports without switching between files and tools.', img: 'boardroom' },
            { role: 'Managers', title: 'Approve and support your team', body: 'Handle leave, overtime and reviews in minutes, and always know who is in today.', img: 'deskChat' },
            { role: 'Employees', title: 'Find answers yourself', body: 'Check leave balances, download payslips, complete training and update details from your phone.', img: 'braidsLaptop' },
          ]} />
        </Container>
      </Section>

      {/* Industries */}
      <Section tone="cream">
        <Container>
          <div className="mb-12 flex flex-wrap items-end justify-between gap-6">
            <SectionIntro eyebrow="Industries" title="Fits the way your industry works." />
            <div className="mb-12 md:mb-16"><TextLink to="/industry/finance">See all industries</TextLink></div>
          </div>
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {INDUSTRIES.map(i => (
              <Link key={i.slug} to={`/industry/${i.slug}`} className="group bb-card overflow-hidden">
                <div className="overflow-hidden"><img src={photo(PHOTOS[i.img], 800)} alt={`${i.name} team at work`} loading="lazy" className="aspect-[4/3] w-full object-cover transition-transform duration-500 group-hover:scale-[1.04]" /></div>
                <div className="p-6"><h3 className="text-lg font-semibold flex items-center justify-between">{i.name}<ArrowRight className="h-4 w-4 text-[var(--bb-leaf)]" /></h3><p className="mt-2 text-sm bb-muted">{i.body}</p></div>
              </Link>
            ))}
          </div>
        </Container>
      </Section>

      {/* Getting started */}
      <Section tone="white">
        <Container className="grid items-center gap-14 lg:grid-cols-2">
          <div>
            <SectionIntro eyebrow="Getting started" title="Up and running this week, not next quarter." />
            <ol className="space-y-8">
              {[
                ['Create your company', 'Sign up, add your logo and choose your currency and working hours.'],
                ['Add your people', 'Create departments and invite employees. They complete their own profiles.'],
                ['Switch on what you need', 'Start with leave and attendance, then add payroll, hiring and reviews when you’re ready.'],
              ].map(([t, b], i) => (
                <li key={t} className="flex gap-5">
                  <span className="bb-display flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--bb-sage)] text-lg text-[var(--bb-forest)]">{i + 1}</span>
                  <div><h3 className="text-lg font-semibold">{t}</h3><p className="mt-1 bb-muted leading-relaxed">{b}</p></div>
                </li>
              ))}
            </ol>
            <div className="mt-10"><PrimaryCta>Create your company account</PrimaryCta></div>
          </div>
          <PhotoFrame img="teamStanding" alt="A small team standing together in their office" aspect="aspect-[5/4]">{(() => { const C = PREVIEWS.onboarding; return <C />; })()}</PhotoFrame>
        </Container>
      </Section>

      {/* Pricing teaser */}
      <Section tone="sage">
        <Container className="grid items-center gap-10 lg:grid-cols-[1.2fr_1fr_1fr]">
          <div>
            <Eyebrow>Simple pricing</Eyebrow>
            <h2 className="bb-display text-3xl md:text-[2.5rem] leading-[1.12]">Pay only for the people you employ.</h2>
            <p className="mt-4 bb-muted text-lg">Every plan includes the full platform. No setup fees, no per-module charges.</p>
            <div className="mt-6"><TextLink to="/pricing">Compare plans</TextLink></div>
          </div>
          {[['Monthly', LANDING_PRICING_MONTHLY_PRICE, 'Flexible, cancel any time'], ['Annual', LANDING_PRICING_ANNUAL_PRICE, 'Best value, billed yearly']].map(([name, price, note]) => (
            <div key={name} className="bb-card p-8">
              <p className="font-semibold">{name}</p>
              <p className="bb-display mt-4 text-5xl">{price}</p>
              <p className="mt-1 text-sm bb-muted">per employee / month</p>
              <p className="mt-5 text-sm">{note}</p>
            </div>
          ))}
        </Container>
      </Section>

      {/* FAQ */}
      <Section tone="cream">
        <Container className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <SectionIntro eyebrow="Questions" title="Frequently asked questions" body="Something else on your mind? Use the chat in the corner and we’ll help." />
          <Faq items={FAQS} />
        </Container>
      </Section>

      <CtaBand title="Give your people a better HR experience." />
      <Suspense fallback={null}><HomepageChatAgent /></Suspense>
    </MarketingShell>
  );
}
