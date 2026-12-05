import { Link } from 'react-router';
import { BarChart3, BookOpen, Clock, DollarSign, FileText, MessageSquare, Settings, Shield, Trophy, UserCheck, Users, ArrowRight } from 'lucide-react';
import { MarketingShell } from '../components/marketing/ProductPage';
import { Container, CtaBand, Eyebrow, Section, SectionIntro } from '../components/marketing/kit';

const CATEGORIES = [
  { icon: Users, title: 'People management', to: '/platform-overview', items: [['Employee profiles', 'Personal details, job information, documents and history.'], ['Org chart', 'See reporting lines across the company.'], ['Departments', 'Group people by team, branch or location.'], ['Role-based access', 'Separate permissions for admins, managers and employees.']] },
  { icon: Clock, title: 'Time & attendance', to: '/time-attendance', items: [['Clock in and out', 'From any phone or computer.'], ['Working hours', 'Set business days and hours for your company.'], ['Overtime', 'Claims routed to managers for approval.'], ['Attendance view', 'Who is in, late or absent today.']] },
  { icon: FileText, title: 'Leave management', to: '/time-attendance', items: [['Leave requests', 'Submitted in a few taps with balance shown.'], ['Approvals', 'Manager and HR approval steps.'], ['Balances', 'Up to date for every leave type.'], ['Team calendar', 'Plan around who is away.']] },
  { icon: DollarSign, title: 'Compensation & payroll', to: '/payroll', items: [['Pay runs', 'Salaries, allowances and deductions in one review.'], ['Payslips', 'Published to each employee’s portal.'], ['Pay grades', 'Ranges for each role and level.'], ['Tax settings', 'Configure the rules your company uses.']] },
  { icon: Trophy, title: 'Performance', to: '/performance-management', items: [['Review cycles', 'Self and manager reviews with reminders.'], ['Goals', 'Set, track and update progress.'], ['360° feedback', 'Input from peers and collaborators.'], ['Disciplinary records', 'Private, access-controlled notes.']] },
  { icon: UserCheck, title: 'Hiring & onboarding', to: '/applicant-tracking', items: [['Job board', 'Public and internal job postings.'], ['Candidate pipeline', 'Track every applicant by stage.'], ['Hiring approvals', 'Sign-off before a role goes live.'], ['Onboarding checklists', 'For joiners and leavers.']] },
  { icon: BookOpen, title: 'Learning & development', to: '/performance-management', items: [['Training programmes', 'Create and assign courses.'], ['Completion tracking', 'See who has finished what.'], ['Internal mobility', 'Support moves between roles.'], ['Skills', 'Record growth over time.']] },
  { icon: MessageSquare, title: 'Communication', to: '/employee-experience', items: [['Announcements', 'Company-wide or by department.'], ['Messages', 'Talk to HR and managers inside Blumebyte.'], ['Meetings', 'Schedule and share meetings.'], ['Surveys', 'Pulse checks and engagement analytics.']] },
  { icon: BarChart3, title: 'Reporting', to: '/hr-data-reporting', items: [['HR dashboards', 'Headcount, leave and attendance at a glance.'], ['Custom reports', 'Filter by department, location and dates.'], ['Engagement analytics', 'Survey results over time.'], ['Exports', 'CSV and PDF downloads.']] },
  { icon: Shield, title: 'Security', to: '/security-policy', items: [['Two-factor sign-in', 'Authenticator app or email codes.'], ['Audit logs', 'A record of important changes.'], ['Company data separation', 'Each company’s data is isolated.'], ['Backups', 'Back up and restore company data.']] },
  { icon: Settings, title: 'Administration', to: '/platform-overview', items: [['Company branding', 'Your logo and colours throughout.'], ['Currency', 'Cedis, naira, shillings, rand and more.'], ['Financial years', 'Match your reporting periods.'], ['Automation', 'Rules that handle repetitive tasks.']] },
];

export default function FeaturesPage() {
  return (
    <MarketingShell title="Features">
      <section className="bb-tone-cream pt-14 pb-16 md:pt-20 md:pb-20">
        <Container className="max-w-3xl">
          <Eyebrow>All features</Eyebrow>
          <h1 className="bb-display text-4xl sm:text-5xl lg:text-[3.4rem] leading-[1.06]">Everything in Blumebyte, in one list.</h1>
          <p className="mt-6 text-lg md:text-xl bb-muted leading-relaxed">Every feature below is included in every plan. Start with the parts you need and switch on the rest as you grow.</p>
        </Container>
      </section>
      <Section tone="white">
        <Container className="space-y-14">
          {CATEGORIES.map(c => (
            <div key={c.title} className="grid gap-8 border-t border-[var(--bb-line)] pt-10 lg:grid-cols-[1fr_2.4fr]">
              <div>
                <span className="mb-4 flex h-11 w-11 items-center justify-center rounded-full bg-[var(--bb-sage)] text-[var(--bb-leaf)]"><c.icon className="h-5 w-5" /></span>
                <h2 className="bb-display text-2xl">{c.title}</h2>
                <Link to={c.to} className="bb-textlink mt-3 text-sm">Learn more <ArrowRight className="h-4 w-4" /></Link>
              </div>
              <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
                {c.items.map(([t, d]) => <div key={t}><dt className="font-semibold">{t}</dt><dd className="mt-1 bb-muted leading-relaxed">{d}</dd></div>)}
              </dl>
            </div>
          ))}
        </Container>
      </Section>
      <CtaBand />
    </MarketingShell>
  );
}
