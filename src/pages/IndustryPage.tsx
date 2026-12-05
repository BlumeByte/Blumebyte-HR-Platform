import { Link, useParams } from 'react-router';
import { MarketingShell } from '../components/marketing/ProductPage';
import { CheckList, Container, CtaBand, Eyebrow, FeatureRow, PhotoFrame, PREVIEWS, PrimaryCta, SecondaryCta, Section, SectionIntro, type PhotoKey, type PreviewKey } from '../components/marketing/kit';

interface Industry {
  name: string;
  title: string;
  intro: string;
  img: PhotoKey;
  preview: PreviewKey;
  challenges: string[];
  features: { title: string; body: string; bullets: string[]; preview: PreviewKey; img?: PhotoKey }[];
}

const INDUSTRIES: Record<string, Industry> = {
  construction: {
    name: 'Construction', img: 'construction', preview: 'timesheet',
    title: 'HR for crews on site and teams in the office.',
    intro: 'Track attendance across sites, approve overtime before payday and keep safety training and equipment records with each worker.',
    challenges: ['Workers spread across several sites', 'Overtime that is hard to verify', 'Safety training and certificates to track', 'Tools and equipment assigned to people'],
    features: [
      { title: 'Attendance from any site', body: 'Supervisors and workers clock in from a phone, so you know who was on site without collecting paper registers.', bullets: ['Mobile clock-in', 'Timesheets per worker', 'Overtime approval before payroll'], preview: 'timesheet' },
      { title: 'Training and equipment on record', body: 'Assign safety training, track completion and record which tools and equipment each worker holds.', bullets: ['Training assignments', 'Asset tracking', 'Documents stored with each profile'], preview: 'onboarding', img: 'construction' },
    ],
  },
  education: {
    name: 'Education', img: 'classroom', preview: 'timeOff',
    title: 'Look after the people who look after learning.',
    intro: 'Manage teaching and support staff across departments and campuses, handle leave around the school calendar and keep qualifications on file.',
    challenges: ['Staff across departments and campuses', 'Leave planned around terms', 'Qualifications and documents to keep current', 'Hiring peaks before each new term'],
    features: [
      { title: 'Leave that works with the school year', body: 'Staff request leave from their phone and heads of department approve it with the team calendar in view.', bullets: ['Leave types and balances', 'Department approvals', 'Shared team calendar'], preview: 'timeOff' },
      { title: 'Hire before term starts', body: 'Post vacancies to the Blumebyte job board and move applicants through interviews in one shared pipeline.', bullets: ['Public job board', 'Candidate pipeline', 'Onboarding checklists'], preview: 'hiring', img: 'roundTable' },
    ],
  },
  finance: {
    name: 'Finance', img: 'boardroom', preview: 'report',
    title: 'People operations with the controls finance teams expect.',
    intro: 'Role-based access, approval steps and audit logs keep sensitive employee and pay data under control, while reports keep leadership informed.',
    challenges: ['Strict control over who sees pay data', 'Approvals that need a clear record', 'Regular reporting to leadership', 'Training and policy acknowledgements'],
    features: [
      { title: 'Access and audit built in', body: 'Every person sees only what their role allows, accounts can require two-factor sign-in and important changes are logged.', bullets: ['Role-based access', 'Two-factor authentication', 'Audit logs'], preview: 'people' },
      { title: 'Reports leadership can use', body: 'Headcount, turnover and compensation reports, filtered by department and exported for board packs.', bullets: ['Headcount and turnover', 'Compensation overview', 'CSV and PDF export'], preview: 'report', img: 'whiteTable' },
    ],
  },
  healthcare: {
    name: 'Healthcare', img: 'clinic', preview: 'timesheet',
    title: 'Keep every shift covered and every licence current.',
    intro: 'Clinics and hospitals run on people. Blumebyte helps you track attendance across shifts, plan leave cover and keep staff documents in order.',
    challenges: ['Round-the-clock shifts', 'Leave that must be covered', 'Licences and certificates with expiry dates', 'High-volume hiring for clinical roles'],
    features: [
      { title: 'Shifts and attendance', body: 'Staff clock in for each shift and managers see who is on duty, late or absent at a glance.', bullets: ['Clock-in per shift', 'Working hours per team', 'Overtime approval'], preview: 'timesheet' },
      { title: 'Documents with every profile', body: 'Store licences and certificates with each employee record and keep training up to date.', bullets: ['Employee documents', 'Training tracking', 'Profile change requests'], preview: 'people', img: 'doctorPhone' },
    ],
  },
  manufacturing: {
    name: 'Manufacturing', img: 'teamStanding', preview: 'timesheet',
    title: 'Shift work, safety and pay, handled in one place.',
    intro: 'Track attendance across shifts, keep safety training current and make sure overtime is approved before it reaches payroll.',
    challenges: ['Multiple shifts and lines', 'Overtime during busy periods', 'Safety training requirements', 'Equipment and PPE assigned to staff'],
    features: [
      { title: 'Attendance for every shift', body: 'Clock-ins and timesheets for each shift, with overtime flagged for supervisor approval.', bullets: ['Shift timesheets', 'Overtime approvals', 'Attendance reports'], preview: 'timesheet' },
      { title: 'Safety training that’s tracked', body: 'Assign training, see who has completed it and keep records ready for inspections.', bullets: ['Training assignments', 'Completion tracking', 'Asset and PPE records'], preview: 'onboarding', img: 'focused' },
    ],
  },
  technology: {
    name: 'Technology', img: 'devPair', preview: 'hiring',
    title: 'Hire fast, onboard well and keep great people growing.',
    intro: 'Scaling teams need a hiring pipeline that keeps up, onboarding that gets people productive and reviews that help them grow.',
    challenges: ['Competitive hiring for skilled roles', 'Remote and hybrid teams', 'Fast onboarding for new joiners', 'Clear growth and review cycles'],
    features: [
      { title: 'A hiring pipeline the team can share', body: 'Post roles publicly, review candidates together and move quickly from interview to offer.', bullets: ['Public job board', 'Shared pipeline', 'Hiring approvals'], preview: 'hiring' },
      { title: 'Growth you can see', body: 'Goals, self reviews and 360° feedback give engineers and designers a clear picture of their progress.', bullets: ['Goals and reviews', '360° feedback', 'Training plans'], preview: 'review', img: 'devSolo' },
    ],
  },
};

export default function IndustryPage() {
  const { industry = 'technology' } = useParams();
  const data = INDUSTRIES[industry] || INDUSTRIES.technology;
  const Hero = PREVIEWS[data.preview];
  return (
    <MarketingShell title={`HR for ${data.name}`}>
      <section className="bb-tone-cream pt-14 pb-28 md:pt-20 md:pb-32">
        <Container className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <Eyebrow>Blumebyte for {data.name.toLowerCase()}</Eyebrow>
            <h1 className="bb-display text-4xl sm:text-5xl lg:text-[3.5rem] leading-[1.06]">{data.title}</h1>
            <p className="mt-6 max-w-xl text-lg md:text-xl bb-muted leading-relaxed">{data.intro}</p>
            <div className="mt-9 flex flex-wrap gap-3"><PrimaryCta /><SecondaryCta to="/platform-overview">Explore the platform</SecondaryCta></div>
          </div>
          <PhotoFrame img={data.img} alt={`${data.name} team at work`} eager className="ml-4 sm:ml-10"><Hero /></PhotoFrame>
        </Container>
      </section>

      <Section tone="forest">
        <Container className="grid gap-10 lg:grid-cols-2 lg:gap-20">
          <div><Eyebrow>What we hear from {data.name.toLowerCase()} teams</Eyebrow><h2 className="bb-display text-3xl md:text-[2.5rem] leading-[1.12]">The HR challenges that come with the job.</h2></div>
          <CheckList items={data.challenges} className="text-lg self-end [&_.bb-check]:bg-white/15 [&_.bb-check]:text-[var(--bb-sun)]" />
        </Container>
      </Section>

      <Section tone="white">
        <Container className="space-y-24 md:space-y-32">
          {data.features.map((f, i) => <FeatureRow key={f.title} {...f} reverse={i % 2 === 1} />)}
        </Container>
      </Section>

      <Section tone="sage">
        <Container>
          <SectionIntro eyebrow="Other industries" title="Blumebyte works across sectors." />
          <div className="flex flex-wrap gap-3">
            {Object.entries(INDUSTRIES).filter(([k]) => k !== industry).map(([k, v]) => (
              <Link key={k} to={`/industry/${k}`} className="rounded-full border border-[var(--bb-line)] bg-[var(--bb-surface)] px-5 py-2.5 font-semibold hover:border-[var(--bb-leaf)]">{v.name}</Link>
            ))}
          </div>
        </Container>
      </Section>

      <CtaBand />
    </MarketingShell>
  );
}
