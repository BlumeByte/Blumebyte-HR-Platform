import { Link } from 'react-router';
import { PublicNavbar, PublicFooter } from '../components/PublicNavFooter';
const features = [
  {
    "title": "Pay Grades & Bands",
    "description": "Define structured salary ranges with customisable pay grades, bands, and job families."
  },
  {
    "title": "Salary Management",
    "description": "Track, adjust, and audit employee compensation with full transparency and history."
  },
  {
    "title": "Merit Increases",
    "description": "Plan and execute merit-based salary increases tied directly to performance ratings."
  },
  {
    "title": "Compensation Analytics",
    "description": "Benchmark salaries against market data to ensure your pay is competitive."
  },
  {
    "title": "Pay Equity Analysis",
    "description": "Identify and close pay gaps across gender, department, and role categories."
  },
  {
    "title": "Bonus Management",
    "description": "Calculate and distribute performance bonuses, commissions, and variable pay automatically."
  },
  {
    "title": "Budget Planning",
    "description": "Set and track compensation budgets at department and company level."
  },
  {
    "title": "Team Compensation View",
    "description": "Managers see their team's full compensation picture with role-based data access."
  },
  {
    "title": "Benchmarking",
    "description": "Compare your pay scales against industry standards to stay competitive."
  }
];
export default function CompensationPage(){return <div className="min-h-screen public-page-bg hr-editorial"><PublicNavbar/><main><section className="grid lg:grid-cols-2 border-b border-border"><div className="px-[6vw] py-24 flex flex-col justify-center"><p className="uppercase tracking-widest text-sm mb-6">Our platform</p><h1 className="text-5xl md:text-7xl font-semibold tracking-tight">Compensation</h1><p className="mt-6 text-lg text-muted-foreground">Explore compensation tools for your HR team and workforce.</p><div className="flex flex-wrap gap-4 mt-8"><Link to="/company-signup" className="bg-foreground text-background px-6 py-4 font-semibold">Get started</Link><Link to="/pricing" className="border border-current px-6 py-4 font-semibold">View pricing</Link></div></div><img src="https://images.unsplash.com/photo-1554224154-26032ffc0d07?auto=format&fit=crop&w=1600&q=82" alt="Compensation workplace" className="w-full h-full min-h-[320px] object-cover"/></section><section className="px-[6vw] py-24"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight mb-12">Explore the capabilities</h2><div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">{features.map((f,i)=><article key={f.title} className="border-t border-border py-8"><p className="text-3xl text-muted-foreground mb-6">{String(i+1).padStart(2,'0')}</p><h3 className="text-2xl font-semibold">{f.title}</h3><p className="mt-4 text-muted-foreground leading-relaxed">{f.description}</p></article>)}</div></section><section className="bg-neutral-950 text-white px-[6vw] py-20 flex flex-wrap justify-between items-center gap-8"><h2 className="text-4xl md:text-5xl font-semibold">Explore BlumeByte HR.</h2><Link to="/platform-overview" className="border border-white px-6 py-4">Platform overview</Link></section></main><PublicFooter/></div>}
