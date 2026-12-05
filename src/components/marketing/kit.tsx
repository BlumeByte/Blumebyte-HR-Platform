import React from 'react';
import { Link } from 'react-router';
import { ArrowRight, Check, ChevronDown } from 'lucide-react';

/* ──────────────────────────────────────────────────────────────────────────
   Blumebyte marketing kit
   Shared building blocks for every public page: layout, headings, photo
   frames, product previews (built from real UI, not screenshots) and CTAs.
   Colours and type live in styles/globals.css under `.bb-site`.
   ────────────────────────────────────────────────────────────────────────── */

export const photo = (id: string, w = 1400) =>
  `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

/** Curated Unsplash photography (free licence) of people at work. */
export const PHOTOS = {
  teamTable: 'photo-1573164574511-73c773193279',
  sofaLaptop: 'photo-1655720357872-ce227e4164ba',
  meetingLaptops: 'photo-1653566031486-dc4ead13a35d',
  teamStanding: 'photo-1620479589423-0abc990883cb',
  boardroom: 'photo-1573167101669-476636b96cea',
  windowDesk: 'photo-1573164574397-dd250bc8a598',
  deskChat: 'photo-1632923943917-a1dd60878fa4',
  braidsLaptop: 'photo-1604933762021-54a5858c9832',
  sofaSmile: 'photo-1573496800440-5c9c48a8d0f0',
  portraitSmile: 'photo-1573495612522-d994e72e5f56',
  thinking: 'photo-1573166953836-06864dc70a21',
  focused: 'photo-1573496358007-6fe62e3d9010',
  whiteTable: 'photo-1739298061707-cefee19941b7',
  handshake: 'photo-1612053494739-770e137fd924',
  twoColleagues: 'photo-1739303987830-ca19742b19bc',
  clinic: 'photo-1631558554184-319c88f4f8a4',
  doctorPhone: 'photo-1576091160399-112ba8d25d1d',
  construction: 'photo-1740825961434-e9287638592b',
  classroom: 'photo-1744809482817-9a9d4fc280af',
  devPair: 'photo-1531482615713-2afd69097998',
  devSolo: 'photo-1528901166007-3784c7dd3653',
  roundTable: 'photo-1653565684985-0b1a64cf7afc',
  outdoorTrio: 'photo-1584012961487-006d0c5c3c99',
  lounge: 'photo-1594098882270-66ce9399b040',
} as const;

export type PhotoKey = keyof typeof PHOTOS;

// ─── Layout ──────────────────────────────────────────────────────────────────
export function Container({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <div className={`mx-auto w-full max-w-[1240px] px-5 sm:px-8 ${className}`}>{children}</div>;
}

export function Section({ children, tone = 'cream', className = '', id }: { children: React.ReactNode; tone?: 'cream' | 'white' | 'sage' | 'forest'; className?: string; id?: string }) {
  return <section id={id} className={`bb-tone-${tone} py-20 md:py-28 ${className}`}>{children}</section>;
}

export function Eyebrow({ children }: { children: React.ReactNode }) {
  return <p className="bb-eyebrow mb-4">{children}</p>;
}

export function SectionIntro({ eyebrow, title, body, center = false }: { eyebrow?: string; title: React.ReactNode; body?: React.ReactNode; center?: boolean }) {
  return (
    <div className={`max-w-2xl ${center ? 'mx-auto text-center' : ''} mb-12 md:mb-16`}>
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <h2 className="bb-display text-3xl md:text-[2.75rem] leading-[1.12]">{title}</h2>
      {body && <p className="mt-5 text-lg bb-muted leading-relaxed">{body}</p>}
    </div>
  );
}

// ─── Buttons ─────────────────────────────────────────────────────────────────
export function PrimaryCta({ to = '/company-signup', children = 'Start your free setup' }: { to?: string; children?: React.ReactNode }) {
  return <Link to={to} className="bb-btn bb-btn-primary">{children}</Link>;
}
export function SecondaryCta({ to, href, children }: { to?: string; href?: string; children: React.ReactNode }) {
  if (href) return <a href={href} className="bb-btn bb-btn-secondary">{children}</a>;
  return <Link to={to || '/'} className="bb-btn bb-btn-secondary">{children}</Link>;
}
export function TextLink({ to, children }: { to: string; children: React.ReactNode }) {
  return <Link to={to} className="bb-textlink">{children}<ArrowRight className="h-4 w-4" /></Link>;
}

export function CheckList({ items, className = '' }: { items: string[]; className?: string }) {
  return (
    <ul className={`space-y-3 ${className}`}>
      {items.map(i => (
        <li key={i} className="flex gap-3 items-start">
          <span className="bb-check mt-0.5"><Check className="h-3.5 w-3.5" strokeWidth={3} /></span>
          <span>{i}</span>
        </li>
      ))}
    </ul>
  );
}

// ─── Photo with optional floating product card ───────────────────────────────
export function PhotoFrame({ img, alt, children, aspect = 'aspect-[4/5]', className = '', eager = false }: { img: PhotoKey; alt: string; children?: React.ReactNode; aspect?: string; className?: string; eager?: boolean }) {
  return (
    <div className={`relative ${className}`}>
      <div className={`overflow-hidden rounded-[28px] ${aspect} bg-[var(--bb-sage)]`}>
        <img src={photo(PHOTOS[img])} alt={alt} loading={eager ? 'eager' : 'lazy'} {...(eager ? { fetchPriority: 'high' as any } : {})} className="h-full w-full object-cover" />
      </div>
      {children && <div className="absolute -bottom-8 -left-4 sm:-left-10 w-[78%] max-w-[360px]">{children}</div>}
    </div>
  );
}

// ─── Product window chrome ───────────────────────────────────────────────────
export function AppWindow({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`bb-window ${className}`} role="img" aria-label={`Blumebyte screen: ${title}`}>
      <div className="flex items-center gap-2 border-b border-[var(--bb-line)] px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-[#e7c3b5]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#ecdca8]" />
        <span className="h-2.5 w-2.5 rounded-full bg-[#bcd6bf]" />
        <span className="ml-3 text-xs font-medium bb-muted truncate">{title}</span>
      </div>
      <div className="p-4 sm:p-5 text-[13px] leading-snug">{children}</div>
    </div>
  );
}

function Avatar({ name, tone = 0 }: { name: string; tone?: number }) {
  const palette = ['#c9dcc6', '#ecd9bf', '#d6d3ea', '#f1cfc4', '#cfe3e6'];
  const initials = name.split(' ').map(p => p[0]).slice(0, 2).join('');
  return <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-[#20302a]" style={{ background: palette[tone % palette.length] }}>{initials}</span>;
}

function Pill({ children, tone = 'green' }: { children: React.ReactNode; tone?: 'green' | 'amber' | 'grey' | 'blue' }) {
  const map = { green: 'bg-[#e3efe1] text-[#2c5e3a]', amber: 'bg-[#f7ecd2] text-[#7a5a14]', grey: 'bg-[#ecebe6] text-[#4b5049]', blue: 'bg-[#e2e8f3] text-[#2f4d7a]' };
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${map[tone]}`}>{children}</span>;
}

// ─── Product previews (illustrative data) ────────────────────────────────────
export function TimeOffCard() {
  return (
    <AppWindow title="Time off request">
      <div className="flex items-center gap-3">
        <Avatar name="Ama Mensah" />
        <div className="flex-1"><p className="font-semibold">Ama Mensah</p><p className="bb-muted text-xs">Annual leave · 12–16 May</p></div>
        <Pill tone="amber">Pending</Pill>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[['Days', '5'], ['Balance', '14'], ['After', '9']].map(([k, v]) => <div key={k} className="rounded-xl bg-[var(--bb-cream)] py-2"><p className="text-lg font-semibold">{v}</p><p className="bb-muted text-[11px]">{k}</p></div>)}
      </div>
      <div className="mt-4 flex gap-2"><span className="flex-1 rounded-lg bg-[var(--bb-forest)] py-2 text-center text-xs font-semibold text-white">Approve</span><span className="flex-1 rounded-lg border border-[var(--bb-line)] py-2 text-center text-xs font-semibold">Decline</span></div>
    </AppWindow>
  );
}

export function PeopleDirectory() {
  const rows = [
    ['Kwame Boateng', 'Operations Lead', 'Accra', 'Active'],
    ['Ngozi Okafor', 'Finance Manager', 'Lagos', 'Active'],
    ['Wanjiru Kamau', 'Product Designer', 'Nairobi', 'On leave'],
    ['Thabo Nkosi', 'Sales Executive', 'Johannesburg', 'Active'],
    ['Efua Asante', 'HR Generalist', 'Kumasi', 'Probation'],
  ];
  return (
    <AppWindow title="People · All employees">
      <div className="mb-3 flex items-center justify-between"><p className="font-semibold">48 employees</p><span className="rounded-lg bg-[var(--bb-forest)] px-3 py-1.5 text-xs font-semibold text-white">+ Add employee</span></div>
      <div className="divide-y divide-[var(--bb-line)]">
        {rows.map(([n, r, c, s], i) => (
          <div key={n} className="flex items-center gap-3 py-2.5">
            <Avatar name={n} tone={i} />
            <div className="min-w-0 flex-1"><p className="font-semibold truncate">{n}</p><p className="bb-muted text-xs truncate">{r} · {c}</p></div>
            <Pill tone={s === 'Active' ? 'green' : s === 'On leave' ? 'blue' : 'amber'}>{s}</Pill>
          </div>
        ))}
      </div>
    </AppWindow>
  );
}

export function PayrollSummary() {
  const lines = [['Gross pay', '184,250.00'], ['Allowances', '21,400.00'], ['Tax & deductions', '-38,912.50'], ['Overtime & expenses', '6,180.00']];
  return (
    <AppWindow title="Payroll · May 2026">
      <div className="flex items-end justify-between">
        <div><p className="bb-muted text-xs">Net pay · 48 employees</p><p className="bb-display text-3xl mt-1">GH₵ 172,917.50</p></div>
        <Pill>Ready to review</Pill>
      </div>
      <div className="mt-4 space-y-2">
        {lines.map(([k, v]) => <div key={k} className="flex justify-between border-b border-dashed border-[var(--bb-line)] pb-2"><span className="bb-muted">{k}</span><span className="font-semibold tabular-nums">{v}</span></div>)}
      </div>
      <div className="mt-4 flex gap-2"><span className="flex-1 rounded-lg bg-[var(--bb-forest)] py-2 text-center text-xs font-semibold text-white">Approve & publish payslips</span></div>
    </AppWindow>
  );
}

export function Timesheet() {
  const days = [['Mon', 8, 'In 08:02'], ['Tue', 8.5, 'In 07:56'], ['Wed', 7.5, 'In 08:15'], ['Thu', 9, 'In 07:48'], ['Fri', 6, 'In 08:05']] as const;
  return (
    <AppWindow title="Timesheet · This week">
      <div className="mb-4 flex items-center justify-between"><div><p className="font-semibold">Kofi Adjei</p><p className="bb-muted text-xs">Warehouse · Day shift</p></div><span className="rounded-full bg-[#e3efe1] px-3 py-1 text-xs font-semibold text-[#2c5e3a]">● Clocked in</span></div>
      <div className="space-y-2">
        {days.map(([d, h, t]) => (
          <div key={d} className="flex items-center gap-3">
            <span className="w-9 font-semibold">{d}</span>
            <div className="h-2.5 flex-1 rounded-full bg-[var(--bb-cream)]"><div className="h-full rounded-full bg-[var(--bb-leaf)]" style={{ width: `${(h / 10) * 100}%` }} /></div>
            <span className="w-10 text-right tabular-nums font-semibold">{h}h</span>
            <span className="hidden sm:block w-16 bb-muted text-xs">{t}</span>
          </div>
        ))}
      </div>
      <div className="mt-4 flex justify-between border-t border-[var(--bb-line)] pt-3"><span className="bb-muted">Total · 1h overtime</span><span className="font-semibold">39h</span></div>
    </AppWindow>
  );
}

export function HiringPipeline() {
  const cols: [string, string[]][] = [['Applied', ['Yaw Owusu', 'Aisha Bello', 'Grace Achieng']], ['Interview', ['Daniel Osei', 'Fatima Sule']], ['Offer', ['Esi Quaye']]];
  return (
    <AppWindow title="Hiring · Customer Success Associate">
      <div className="grid grid-cols-3 gap-2">
        {cols.map(([c, people], ci) => (
          <div key={c} className="rounded-xl bg-[var(--bb-cream)] p-2">
            <p className="mb-2 flex justify-between text-xs font-semibold"><span>{c}</span><span className="bb-muted">{people.length}</span></p>
            <div className="space-y-2">{people.map((p, i) => <div key={p} className="rounded-lg bg-[var(--bb-surface)] p-2 shadow-sm"><div className="flex items-center gap-2"><Avatar name={p} tone={ci + i} /><span className="text-xs font-semibold leading-tight">{p}</span></div></div>)}</div>
          </div>
        ))}
      </div>
    </AppWindow>
  );
}

export function OnboardingChecklist() {
  const items: [string, boolean][] = [['Sign employment contract', true], ['Upload ID and bank details', true], ['Laptop and email account', true], ['Meet your buddy', false], ['Complete safety training', false]];
  return (
    <AppWindow title="Onboarding · Esi Quaye">
      <div className="mb-3 flex items-center justify-between"><p className="font-semibold">First week</p><span className="bb-muted text-xs">3 of 5 done</span></div>
      <div className="mb-4 h-2 rounded-full bg-[var(--bb-cream)]"><div className="h-full w-3/5 rounded-full bg-[var(--bb-leaf)]" /></div>
      <ul className="space-y-2">
        {items.map(([t, done]) => <li key={t} className="flex items-center gap-2.5"><span className={`flex h-5 w-5 items-center justify-center rounded-md border ${done ? 'bg-[var(--bb-leaf)] border-[var(--bb-leaf)] text-white' : 'border-[var(--bb-line)]'}`}>{done && <Check className="h-3 w-3" strokeWidth={3} />}</span><span className={done ? 'bb-muted line-through' : 'font-medium'}>{t}</span></li>)}
      </ul>
    </AppWindow>
  );
}

export function ReviewCard() {
  const goals: [string, number][] = [['Reduce ticket backlog', 80], ['Launch customer onboarding guide', 100], ['Mentor two new hires', 50]];
  return (
    <AppWindow title="Performance review · H1 2026">
      <div className="mb-4 flex items-center gap-3"><Avatar name="Daniel Osei" tone={2} /><div className="flex-1"><p className="font-semibold">Daniel Osei</p><p className="bb-muted text-xs">Reviewer: Ngozi Okafor</p></div><Pill tone="blue">Self review done</Pill></div>
      <div className="space-y-3">
        {goals.map(([g, p]) => <div key={g}><div className="mb-1 flex justify-between text-xs"><span className="font-medium">{g}</span><span className="bb-muted">{p}%</span></div><div className="h-2 rounded-full bg-[var(--bb-cream)]"><div className="h-full rounded-full bg-[var(--bb-leaf)]" style={{ width: `${p}%` }} /></div></div>)}
      </div>
      <div className="mt-4 rounded-xl bg-[var(--bb-cream)] p-3 text-xs leading-relaxed"><span className="font-semibold">Manager note:</span> Daniel took ownership of the support queue and trained two new teammates. Next step: lead the Q3 onboarding project.</div>
    </AppWindow>
  );
}

export function CompBands() {
  const bands: [string, number, number, number][] = [['Associate', 10, 40, 28], ['Specialist', 25, 60, 47], ['Senior', 45, 80, 70], ['Lead', 60, 95, 66]];
  return (
    <AppWindow title="Compensation · Pay bands">
      <p className="mb-4 font-semibold">Customer team · Pay grades</p>
      <div className="space-y-3.5">
        {bands.map(([b, lo, hi, pos]) => <div key={b} className="flex items-center gap-3"><span className="w-20 text-xs font-medium">{b}</span><div className="relative h-3 flex-1 rounded-full bg-[var(--bb-cream)]"><div className="absolute h-full rounded-full bg-[#c9dcc6]" style={{ left: `${lo}%`, width: `${hi - lo}%` }} /><div className="absolute top-1/2 h-4 w-1.5 -translate-y-1/2 rounded bg-[var(--bb-forest)]" style={{ left: `${pos}%` }} /></div></div>)}
      </div>
      <p className="mt-4 bb-muted text-xs">Marker shows each team's current average against its approved range.</p>
    </AppWindow>
  );
}

export function ReportChart() {
  const bars = [42, 44, 43, 46, 47, 48];
  const months = ['Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May'];
  return (
    <AppWindow title="Reports · Headcount">
      <div className="mb-4 flex items-end justify-between"><div><p className="bb-muted text-xs">Headcount</p><p className="bb-display text-3xl">48</p></div><span className="text-xs font-semibold text-[#2c5e3a]">+6 in six months</span></div>
      <div className="flex h-28 items-end gap-3">
        {bars.map((b, i) => <div key={i} className="flex flex-1 flex-col items-center gap-1.5"><div className="w-full rounded-t-md bg-[var(--bb-leaf)]" style={{ height: `${(b - 30) * 5}%`, opacity: i === bars.length - 1 ? 1 : 0.55 }} /><span className="bb-muted text-[11px]">{months[i]}</span></div>)}
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 text-center">
        {[['Turnover', '4.1%'], ['Avg tenure', '2.6 yrs'], ['Open roles', '3']].map(([k, v]) => <div key={k} className="rounded-xl bg-[var(--bb-cream)] py-2"><p className="font-semibold">{v}</p><p className="bb-muted text-[11px]">{k}</p></div>)}
      </div>
    </AppWindow>
  );
}

export function PulseSurvey() {
  const answers: [string, number][] = [['I know what is expected of me', 86], ['My manager gives useful feedback', 74], ['I would recommend working here', 81]];
  return (
    <AppWindow title="Surveys · May pulse check">
      <div className="mb-4 flex items-center justify-between"><p className="font-semibold">41 of 48 responded</p><Pill>85% response</Pill></div>
      <div className="space-y-3">
        {answers.map(([q, v]) => <div key={q}><div className="mb-1 flex justify-between text-xs"><span className="font-medium">{q}</span><span className="font-semibold">{v}%</span></div><div className="h-2 rounded-full bg-[var(--bb-cream)]"><div className="h-full rounded-full bg-[var(--bb-leaf)]" style={{ width: `${v}%` }} /></div></div>)}
      </div>
      <div className="mt-4 rounded-xl bg-[var(--bb-cream)] p-3 text-xs">📣 New announcement: <span className="font-semibold">Mid-year town hall on Friday</span></div>
    </AppWindow>
  );
}

export function EmployeeHome() {
  return (
    <AppWindow title="My Blumebyte">
      <p className="bb-display text-xl">Good morning, Wanjiru</p>
      <div className="mt-4 grid grid-cols-2 gap-2">
        {[['Leave balance', '14 days'], ['Next payday', '28 May'], ['Training due', '1 course'], ['Hours this week', '31.5h']].map(([k, v]) => <div key={k} className="rounded-xl bg-[var(--bb-cream)] p-3"><p className="bb-muted text-[11px]">{k}</p><p className="font-semibold mt-0.5">{v}</p></div>)}
      </div>
      <div className="mt-3 flex gap-2"><span className="flex-1 rounded-lg bg-[var(--bb-forest)] py-2 text-center text-xs font-semibold text-white">Request time off</span><span className="flex-1 rounded-lg border border-[var(--bb-line)] py-2 text-center text-xs font-semibold">View payslip</span></div>
    </AppWindow>
  );
}

export const PREVIEWS = {
  timeOff: TimeOffCard,
  people: PeopleDirectory,
  payroll: PayrollSummary,
  timesheet: Timesheet,
  hiring: HiringPipeline,
  onboarding: OnboardingChecklist,
  review: ReviewCard,
  comp: CompBands,
  report: ReportChart,
  pulse: PulseSurvey,
  home: EmployeeHome,
} as const;
export type PreviewKey = keyof typeof PREVIEWS;

// ─── Composite blocks ────────────────────────────────────────────────────────
export function FeatureRow({ eyebrow, title, body, bullets, img, preview, reverse = false }: { eyebrow?: string; title: string; body: string; bullets?: string[]; img?: PhotoKey; preview?: PreviewKey; reverse?: boolean }) {
  const Preview = preview ? PREVIEWS[preview] : null;
  return (
    <div className="grid items-center gap-12 md:gap-16 lg:grid-cols-2">
      <div className={reverse ? 'lg:order-2' : ''}>
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <h3 className="bb-display text-2xl md:text-[2.1rem] leading-tight">{title}</h3>
        <p className="mt-5 text-lg bb-muted leading-relaxed">{body}</p>
        {bullets && <CheckList items={bullets} className="mt-7" />}
      </div>
      <div className={reverse ? 'lg:order-1' : ''}>
        {img ? (
          <PhotoFrame img={img} alt={title} aspect="aspect-[5/4]" className="mb-8 lg:mb-0">{Preview && <Preview />}</PhotoFrame>
        ) : Preview ? (
          <div className="bb-preview-stage"><Preview /></div>
        ) : null}
      </div>
    </div>
  );
}

export function RoleColumns({ items }: { items: { role: string; title: string; body: string; img: PhotoKey }[] }) {
  return (
    <div className="grid gap-8 md:grid-cols-3">
      {items.map(i => (
        <article key={i.role} className="bb-card overflow-hidden">
          <img src={photo(PHOTOS[i.img], 900)} alt={i.title} loading="lazy" className="aspect-[4/3] w-full object-cover" />
          <div className="p-7">
            <Eyebrow>{i.role}</Eyebrow>
            <h3 className="bb-display text-xl leading-snug">{i.title}</h3>
            <p className="mt-3 bb-muted leading-relaxed">{i.body}</p>
          </div>
        </article>
      ))}
    </div>
  );
}

export function Faq({ items }: { items: { q: string; a: string }[] }) {
  return (
    <div className="divide-y divide-[var(--bb-line)] border-y border-[var(--bb-line)]">
      {items.map(i => (
        <details key={i.q} className="group py-5">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-lg font-semibold">
            {i.q}
            <ChevronDown className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180" />
          </summary>
          <p className="mt-3 max-w-3xl bb-muted leading-relaxed">{i.a}</p>
        </details>
      ))}
    </div>
  );
}

export function CtaBand({ title = 'See how Blumebyte fits your team.', body = 'Set up your company, invite a few people and run your first leave request in an afternoon. No implementation project required.' }: { title?: string; body?: string }) {
  return (
    <section className="bb-tone-forest py-20 md:py-24">
      <Container className="grid items-center gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div>
          <h2 className="bb-display text-3xl md:text-5xl leading-[1.1]">{title}</h2>
          <p className="mt-5 max-w-xl text-lg opacity-85 leading-relaxed">{body}</p>
        </div>
        <div className="flex flex-wrap gap-3 lg:justify-end">
          <Link to="/company-signup" className="bb-btn bb-btn-light">Start your free setup</Link>
          <Link to="/pricing" className="bb-btn bb-btn-ghost-light">See pricing</Link>
        </div>
      </Container>
    </section>
  );
}

export function RelatedLinks({ links }: { links: { label: string; to: string; body: string }[] }) {
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {links.map(l => (
        <Link key={l.to} to={l.to} className="bb-card group block p-7 transition-colors hover:border-[var(--bb-leaf)]">
          <h3 className="text-lg font-semibold">{l.label}</h3>
          <p className="mt-2 bb-muted leading-relaxed">{l.body}</p>
          <span className="bb-textlink mt-5">Learn more <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" /></span>
        </Link>
      ))}
    </div>
  );
}
