import { Link } from 'react-router';
import { Check, ArrowUpRight } from 'lucide-react';
import { PublicNavbar, PublicFooter } from '../components/PublicNavFooter';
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
        '24/7 Support',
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
        '24/7 Support',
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


return <div className="min-h-screen public-page-bg hr-editorial"><PublicNavbar/><main>
<section className="grid lg:grid-cols-2 border-b border-border"><div className="px-[6vw] py-24 flex flex-col justify-center"><p className="uppercase tracking-widest text-sm mb-6">Plans & pricing</p><h1 className="text-5xl md:text-7xl font-semibold tracking-tight">Pricing for your team.</h1><p className="mt-6 text-lg text-muted-foreground">Choose a subscription based on the size of your workforce. Compare monthly, annual and enterprise plans.</p></div><img src="https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=1400&q=82" alt="Business planning documents" className="w-full h-full min-h-[280px] object-cover"/></section>
<section className="px-[6vw] py-20"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight mb-12">Compare plans</h2><div className="grid lg:grid-cols-3 gap-6">{pricingPlans.map(plan=><article key={plan.name} className="border border-border p-8 flex flex-col bg-background text-foreground"><div className="min-h-[220px]"><p className="text-sm uppercase tracking-widest mb-5">{plan.popular?'Annual subscription':'Subscription'}</p><h3 className="text-2xl font-semibold">{plan.name}</h3><p className="mt-5 text-5xl font-semibold">{plan.price}</p><p className="text-muted-foreground">{plan.period}</p><p className="mt-3 text-sm">{plan.billingCycle}</p><p className="mt-3 text-muted-foreground">{plan.description}</p></div><ul className="border-t border-border pt-6 mt-6 space-y-3 flex-1">{plan.features.map(feature=><li key={feature} className="flex items-start gap-3 text-sm"><Check className="w-5 h-5 shrink-0"/>{feature}</li>)}</ul>{plan.contactLink?<a href={plan.contactLink} className="mt-8 border border-current px-6 py-4 text-center font-semibold">Contact sales</a>:<Link to="/company-signup" className="mt-8 bg-foreground text-background px-6 py-4 text-center font-semibold">Get started</Link>}</article>)}</div></section>
<section className="px-[6vw] py-20 border-t border-border grid lg:grid-cols-2 gap-12"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight">Frequently asked questions</h2><div>{faqs.map(faq=><details key={faq.question} className="border-b border-border py-6"><summary className="cursor-pointer font-semibold text-lg">{faq.question}</summary><p className="mt-4 text-muted-foreground">{faq.answer}</p></details>)}</div></section><section className="bg-neutral-950 text-white px-[6vw] py-20 flex flex-wrap justify-between items-center gap-8"><h2 className="text-4xl md:text-5xl font-semibold">Find the right plan.</h2><a href="https://blumebyte.com/contact/" className="border border-white px-6 py-4 inline-flex items-center gap-3">Contact sales <ArrowUpRight size={18}/></a></section></main><PublicFooter/></div>;
}
