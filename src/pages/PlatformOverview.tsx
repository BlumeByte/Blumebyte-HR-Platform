import { Link } from 'react-router';
import { ArrowRight, BarChart3, Clock, DollarSign, Heart, Trophy, UserCheck, Users, Award, ShieldCheck } from 'lucide-react';
import { MarketingShell } from '../components/marketing/ProductPage';
import { Container, CtaBand, Eyebrow, FeatureRow, PhotoFrame, PREVIEWS, PrimaryCta, SecondaryCta, Section, SectionIntro } from '../components/marketing/kit';

const MODULES = [
  { icon: Users, title: 'Employee records', body: 'Profiles, documents, departments and org chart.', to: '/features' },
  { icon: Clock, title: 'Time & attendance', body: 'Clock-ins, timesheets, leave and overtime.', to: '/time-attendance' },
  { icon: DollarSign, title: 'Payroll', body: 'Pay runs, tax settings and self-service payslips.', to: '/payroll' },
  { icon: Award, title: 'Compensation', body: 'Pay grades, bands, benefits and salary history.', to: '/compensation' },
  { icon: UserCheck, title: 'Applicant tracking', body: 'Job board, candidate pipeline and approvals.', to: '/applicant-tracking' },
  { icon: Heart, title: 'Onboarding', body: 'Checklists for joiners and leavers, plus assets.', to: '/onboarding' },
  { icon: Trophy, title: 'Performance', body: 'Goals, reviews, 360° feedback and training.', to: '/performance-management' },
  { icon: BarChart3, title: 'Reporting', body: 'Headcount, turnover, leave and hiring reports.', to: '/hr-data-reporting' },
  { icon: ShieldCheck, title: 'Security', body: 'Role-based access, 2FA, audit logs and backups.', to: '/security-policy' },
];

export default function PlatformOverview() {
  const Home = PREVIEWS.people;
  return (
    <MarketingShell title="Platform overview">
      <section className="bb-tone-cream pt-14 pb-28 md:pt-20 md:pb-32">
        <Container className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <Eyebrow>Platform overview</Eyebrow>
            <h1 className="bb-display text-4xl sm:text-5xl lg:text-[3.6rem] leading-[1.06]">One home for your people and everything HR does for them.</h1>
            <p className="mt-6 max-w-xl text-lg md:text-xl bb-muted leading-relaxed">Blumebyte is built around a single employee record. Hiring, onboarding, leave, attendance, pay and performance all read from it and write back to it, so your information stays accurate without double entry.</p>
            <div className="mt-9 flex flex-wrap gap-3"><PrimaryCta /><SecondaryCta to="/pricing">See pricing</SecondaryCta></div>
          </div>
          <PhotoFrame img="meetingLaptops" alt="Colleagues working together on laptops" eager className="ml-4 sm:ml-10"><Home /></PhotoFrame>
        </Container>
      </section>

      <Section tone="white">
        <Container>
          <SectionIntro eyebrow="What’s included" title="Every module included in every plan." body="Start with what you need today. Everything else is already there when you’re ready." />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {MODULES.map(m => (
              <Link key={m.title} to={m.to} className="bb-card group flex gap-4 p-6 transition-colors hover:border-[var(--bb-leaf)]">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--bb-sage)] text-[var(--bb-leaf)]"><m.icon className="h-5 w-5" /></span>
                <div><h3 className="font-semibold flex items-center gap-2">{m.title}<ArrowRight className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100 text-[var(--bb-leaf)]" /></h3><p className="mt-1 text-sm bb-muted leading-relaxed">{m.body}</p></div>
              </Link>
            ))}
          </div>
        </Container>
      </Section>

      <Section tone="cream">
        <Container className="space-y-24 md:space-y-32">
          <FeatureRow eyebrow="Self-service" title="Employees help themselves, so HR doesn’t have to." body="The employee portal gives every person their own view of Blumebyte: leave balance, payslips, training, documents and announcements. Most everyday questions never reach HR." bullets={['Request leave and see balances', 'Download payslips', 'Update personal details for HR approval']} img="sofaSmile" preview="home" />
          <FeatureRow eyebrow="Approvals" title="Managers approve in minutes, not days." body="Leave, overtime, expenses and hiring requests go to the right approver with everything they need to decide. Every decision is recorded." bullets={['One approval queue per manager', 'Notifications by email and in-app', 'Audit trail for every change']} preview="timeOff" reverse />
          <FeatureRow eyebrow="Multi-company" title="Built for groups and growing businesses." body="Manage several companies or branches with separate data, branding and currency, and switch between them from one login when you have access." bullets={['Separate data per company', 'Your logo and colours', 'Company currency and working hours']} preview="report" />
        </Container>
      </Section>

      <CtaBand />
    </MarketingShell>
  );
}
