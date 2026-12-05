import { CreditCard, FileSpreadsheet, Mail, KeyRound, Sparkles } from 'lucide-react';
import { MarketingShell } from '../components/marketing/ProductPage';
import { Container, CtaBand, Eyebrow, PrimaryCta, Section, SectionIntro } from '../components/marketing/kit';
import { LANDING_CONTACT_URL } from '../lib/developer-config';

const BUILT_IN = [
  { icon: KeyRound, name: 'Google sign-in', body: 'Employees can sign in with their Google account instead of another password.' },
  { icon: Mail, name: 'Email notifications', body: 'Approvals, announcements, new job applications and security alerts are delivered by email.' },
  { icon: CreditCard, name: 'Paystack billing', body: 'Pay for your Blumebyte subscription and licences securely through Paystack.' },
  { icon: Sparkles, name: 'Claude & ChatGPT', body: 'Admins can connect their own Claude or ChatGPT account to power the in-app HR assistant, with custom instructions for your policies.' },
  { icon: FileSpreadsheet, name: 'CSV & PDF export', body: 'Export employee data and reports to share with your accountant, auditors or other systems.' },
];

export default function IntegrationsPage() {
  return (
    <MarketingShell title="Integrations">
      <section className="bb-tone-cream pt-14 pb-16 md:pt-20 md:pb-20">
        <Container className="max-w-3xl">
          <Eyebrow>Integrations</Eyebrow>
          <h1 className="bb-display text-4xl sm:text-5xl lg:text-[3.4rem] leading-[1.06]">Works with the way you already work.</h1>
          <p className="mt-6 text-lg md:text-xl bb-muted leading-relaxed">Blumebyte includes the connections most growing companies need from day one, and your data is always exportable so it can move wherever you need it.</p>
        </Container>
      </section>

      <Section tone="white">
        <Container>
          <SectionIntro eyebrow="Included in every plan" title="Built-in connections" />
          <div className="grid gap-5 md:grid-cols-2">
            {BUILT_IN.map(i => (
              <div key={i.name} className="bb-card flex gap-5 p-7">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--bb-sage)] text-[var(--bb-leaf)]"><i.icon className="h-5 w-5" /></span>
                <div><h3 className="text-lg font-semibold">{i.name}</h3><p className="mt-2 bb-muted leading-relaxed">{i.body}</p></div>
              </div>
            ))}
          </div>
        </Container>
      </Section>

      <Section tone="sage">
        <Container className="grid items-center gap-10 lg:grid-cols-[1.4fr_1fr]">
          <div>
            <Eyebrow>Need something else?</Eyebrow>
            <h2 className="bb-display text-3xl md:text-[2.5rem] leading-[1.12]">Tell us what you’d like Blumebyte to connect to.</h2>
            <p className="mt-5 text-lg bb-muted leading-relaxed max-w-xl">Accounting, messaging or a system built in-house: we prioritise new integrations based on what customers ask for.</p>
          </div>
          <div className="flex flex-wrap gap-3 lg:justify-end">
            <a href={LANDING_CONTACT_URL} className="bb-btn bb-btn-primary">Request an integration</a>
            <PrimaryCta to="/platform-overview">Explore the platform</PrimaryCta>
          </div>
        </Container>
      </Section>

      <CtaBand />
    </MarketingShell>
  );
}
