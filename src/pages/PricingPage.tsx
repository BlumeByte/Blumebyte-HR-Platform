import { Link } from 'react-router';
import { Check } from 'lucide-react';
import { MarketingShell } from '../components/marketing/ProductPage';
import { Container, CtaBand, Eyebrow, Faq, Section, SectionIntro } from '../components/marketing/kit';
type PricingPlan = {
  name: string;
  price: string;
  period: string;
  billingCycle: string;
  description: string;
  features: string[];
  popular?: boolean;
  savings?: string;
  contactLink?: string;
};


export default function PricingPage(){
  const pricingPlans: PricingPlan[] = [
    {
      name: 'Monthly Plan',
      price: '$3.55',
      period: '/employee/month',
      billingCycle: 'Billed monthly',
      description: 'Perfect for companies wanting flexibility',
      features: [
        'Operations and Compliance',
        'Performance Management',
        'Organization Management',
        'Compensation and Payroll',
        'Reporting and Analytics',
        'Time and Attendance',
        'People Management',
        'Learning and Development',
        'System Administration',
        'Communication',
        'Documents',
        'Assets',
        'Employee Self-Service Portal',
        'Leave Management',
        'Recruitment & Hiring',
        'Email and in-app support',
      ],
    },
    {
      name: 'Yearly Plan',
      price: '$2.55',
      period: '/employee/month',
      billingCycle: 'Billed annually at $30.60/employee',
      description: 'Best value for growing companies',
      features: [
        'Operations and Compliance',
        'Performance Management',
        'Organization Management',
        'Compensation and Payroll',
        'Reporting and Analytics',
        'Time and Attendance',
        'People Management',
        'Learning and Development',
        'System Administration',
        'Communication',
        'Documents',
        'Assets',
        'Employee Self-Service Portal',
        'Leave Management',
        'Recruitment & Hiring',
        'Email and in-app support',
        'Priority Support',
        'Quarterly Business Reviews',
      ],
      popular: true,
    },
    {
      name: 'Enterprise',
      price: 'Custom',
      period: '',
      billingCycle: 'Tailored for your needs',
      description: 'For large organizations with specific requirements',
      features: [
        'Everything in Yearly Plan',
        'Custom Integrations',
        'Dedicated Account Manager',
        'White-label Options',
        'Advanced Security Features',
        'Custom SLA',
        'Onboarding Support',
        'Training Sessions',
      ],
      contactLink: 'https://blumebyte.com/contact/',
    },
  ];

  const faqs = [
    {
      question: 'How is pricing calculated?',
      answer: 'Pricing is per employee per month. Monthly plan is $3.55/employee/month. Annual plan is $2.55/employee/month ($30.60/employee/year). Minimum purchase is 2 licenses.'
    },
    {
      question: 'Can I change plans later?',
      answer: 'Yes, you can upgrade or downgrade your plan at any time. Changes take effect at the next billing cycle.'
    },
    {
      question: 'What payment methods do you accept?',
      answer: 'We accept all major credit cards and bank transfers via Paystack.'
    },
    {
      question: 'Is there a setup fee?',
      answer: 'No, there are no setup fees or hidden costs. Pay only for what you use.'
    },
    {
      question: 'Do you offer refunds?',
      answer: 'Yes, we offer a 30-day money-back guarantee if you\'re not satisfied.'
    },
  ];


return (
    <MarketingShell title="Pricing">
      <section className="bb-tone-cream pt-14 pb-14 md:pt-20 md:pb-16">
        <Container className="max-w-3xl text-center">
          <Eyebrow>Plans & pricing</Eyebrow>
          <h1 className="bb-display text-4xl sm:text-5xl lg:text-[3.4rem] leading-[1.06]">Simple pricing. Every feature included.</h1>
          <p className="mt-6 text-lg md:text-xl bb-muted leading-relaxed">Pay per employee, per month. Every plan includes the full Blumebyte platform with no setup fees and no per-module charges.</p>
        </Container>
      </section>
      <section className="bb-tone-cream pb-24">
        <Container className="grid gap-6 lg:grid-cols-3">
          {pricingPlans.map(plan => (
            <article key={plan.name} className={`bb-card flex flex-col p-8 ${plan.popular ? 'ring-2 ring-[var(--bb-leaf)]' : ''}`}>
              <div className="flex items-center justify-between"><h2 className="text-xl font-semibold">{plan.name}</h2>{plan.popular && <span className="rounded-full bg-[var(--bb-sage)] px-3 py-1 text-xs font-semibold text-[var(--bb-leaf)]">Best value</span>}</div>
              <p className="mt-2 bb-muted">{plan.description}</p>
              <p className="bb-display mt-6 text-5xl">{plan.price}<span className="ml-1 font-sans text-base font-normal bb-muted">{plan.period}</span></p>
              <p className="mt-2 text-sm bb-muted">{plan.billingCycle}</p>
              {plan.contactLink
                ? <a href={plan.contactLink} className="bb-btn bb-btn-secondary mt-7">Talk to sales</a>
                : <Link to="/company-signup" className="bb-btn bb-btn-primary mt-7">Get started</Link>}
              <ul className="mt-8 space-y-3 border-t border-[var(--bb-line)] pt-6 text-[15px]">
                {plan.features.map(f => <li key={f} className="flex gap-3"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bb-leaf)]" strokeWidth={3} />{f}</li>)}
              </ul>
            </article>
          ))}
        </Container>
      </section>
      <Section tone="white">
        <Container className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <SectionIntro eyebrow="Questions" title="Pricing questions" />
          <Faq items={faqs.map(f => ({ q: f.question, a: f.answer }))} />
        </Container>
      </Section>
      <CtaBand title="Ready when you are." />
    </MarketingShell>
  );
}
