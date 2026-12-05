import { Link } from 'react-router';
import { Check } from 'lucide-react';
import { MarketingShell } from '../components/marketing/ProductPage';
import { Container, CtaBand, Eyebrow, Faq, Section, SectionIntro } from '../components/marketing/kit';
import { DISPLAY_CURRENCIES, PRICE_USD, useLocalPricing } from '../lib/local-pricing';
type PricingPlan = {
  name: string;
  price: string;
  priceUsd?: number;
  yearlyTotalUsd?: number;
  period: string;
  billingCycle: string;
  description: string;
  features: string[];
  popular?: boolean;
  savings?: string;
  contactLink?: string;
};


export default function PricingPage(){
  const pricing = useLocalPricing();
  const pricingPlans: PricingPlan[] = [
    {
      name: 'Monthly Plan',
      price: '$3.55',
      priceUsd: PRICE_USD.monthly,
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
      priceUsd: PRICE_USD.yearlyPerMonth,
      yearlyTotalUsd: PRICE_USD.yearly,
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
      answer: `Pricing is per employee per month. Monthly plan is ${pricing.format(PRICE_USD.monthly)}/employee/month. Annual plan is ${pricing.format(PRICE_USD.yearlyPerMonth)}/employee/month (${pricing.format(PRICE_USD.yearly)}/employee/year). Minimum purchase is 2 licenses.${pricing.isLocal ? ` Prices in ${pricing.currency} are converted from US dollars at today's rate.` : ''}`
    },
    {
      question: 'Can I change plans later?',
      answer: 'Yes, you can upgrade or downgrade your plan at any time. Changes take effect at the next billing cycle.'
    },
    {
      question: 'What payment methods do you accept?',
      answer: `We accept cards, mobile money and bank transfers through Paystack. Payments are charged in ${pricing.chargeCurrency} at the day's exchange rate, and you see the exact amount before you pay.`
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
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2 text-sm">
            <label htmlFor="bb-price-currency" className="bb-muted">Show prices in</label>
            <select
              id="bb-price-currency"
              value={pricing.currency}
              onChange={e => pricing.setCurrency(e.target.value)}
              className="rounded-full border border-[var(--bb-line)] bg-white px-3 py-1.5 text-sm font-medium dark:bg-slate-900"
              translate="no"
            >
              {DISPLAY_CURRENCIES.map(c => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
            </select>
          </div>
        </Container>
      </section>
      <section className="bb-tone-cream pb-24">
        <Container className="grid gap-6 lg:grid-cols-3">
          {pricingPlans.map(plan => (
            <article key={plan.name} className={`bb-card flex flex-col p-8 ${plan.popular ? 'ring-2 ring-[var(--bb-leaf)]' : ''}`}>
              <div className="flex items-center justify-between"><h2 className="text-xl font-semibold">{plan.name}</h2>{plan.popular && <span className="rounded-full bg-[var(--bb-sage)] px-3 py-1 text-xs font-semibold text-[var(--bb-leaf)]">Best value</span>}</div>
              <p className="mt-2 bb-muted">{plan.description}</p>
              <p className="bb-display mt-6 text-4xl sm:text-5xl break-words">{plan.priceUsd != null ? pricing.format(plan.priceUsd) : plan.price}<span className="ml-1 font-sans text-base font-normal bb-muted">{plan.period}</span></p>
              {plan.priceUsd != null && pricing.isLocal && <p className="mt-1 text-xs bb-muted">≈ {pricing.formatUsd(plan.priceUsd)} USD</p>}
              <p className="mt-2 text-sm bb-muted">{plan.yearlyTotalUsd != null ? `Billed annually at ${pricing.format(plan.yearlyTotalUsd)}/employee` : plan.billingCycle}</p>
              {plan.contactLink
                ? <a href={plan.contactLink} className="bb-btn bb-btn-secondary mt-7">Talk to sales</a>
                : <Link to="/company-signup" className="bb-btn bb-btn-primary mt-7">Get started</Link>}
              <ul className="mt-8 space-y-3 border-t border-[var(--bb-line)] pt-6 text-[15px]">
                {plan.features.map(f => <li key={f} className="flex gap-3"><Check className="mt-0.5 h-4 w-4 shrink-0 text-[var(--bb-leaf)]" strokeWidth={3} />{f}</li>)}
              </ul>
            </article>
          ))}
        </Container>
        <Container className="mt-6 max-w-3xl text-center text-sm bb-muted">
          {pricing.isLocal
            ? `Prices in ${pricing.currency} are estimates converted from US dollars at today's rate. `
            : ''}
          Payments are processed securely by Paystack in {pricing.chargeCurrency}
          {pricing.formatCharge(PRICE_USD.monthly) ? ` (today about ${pricing.formatCharge(PRICE_USD.monthly)} per employee on the monthly plan)` : ''}; you see the exact amount before you pay.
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
