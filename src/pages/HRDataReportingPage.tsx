import { Link } from 'react-router';
import { PublicNavbar, PublicFooter } from '../components/PublicNavFooter';
const features = [
  {
    "title": "Advanced Analytics",
    "description": "Deep-dive into workforce trends, turnover, productivity, and engagement with customisable dashboards."
  },
  {
    "title": "Real-Time Reporting",
    "description": "Get up-to-the-minute data on attendance, performance, and all key HR metrics."
  },
  {
    "title": "Custom Report Builder",
    "description": "Create tailored reports for any stakeholder — board decks, compliance filings, or team reviews."
  },
  {
    "title": "Headcount Analytics",
    "description": "Track workforce growth, department distribution, and hiring trends over any time period."
  },
  {
    "title": "Time & Attendance Reports",
    "description": "Analyse attendance patterns, overtime usage, and leave trends organisation-wide."
  },
  {
    "title": "Compensation Analytics",
    "description": "Benchmark salaries, model cost scenarios, and monitor compensation vs budget."
  },
  {
    "title": "Performance Insights",
    "description": "Combine goal data, review scores, and 360 feedback into a unified performance view."
  },
  {
    "title": "Compliance Reporting",
    "description": "Generate pre-built regulatory reports and maintain audit-ready documentation."
  },
  {
    "title": "Role-Based Access",
    "description": "Control who sees what — sensitive payroll and individual data are protected by default."
  }
];
export default function HRDataReportingPage(){return <div className="min-h-screen public-page-bg hr-editorial"><PublicNavbar/><main><section className="grid lg:grid-cols-2 border-b border-border"><div className="px-[6vw] py-24 flex flex-col justify-center"><p className="uppercase tracking-widest text-sm mb-6">Our platform</p><h1 className="text-5xl md:text-7xl font-semibold tracking-tight">HR data & reporting</h1><p className="mt-6 text-lg text-muted-foreground">Explore hr data & reporting tools for your HR team and workforce.</p><div className="flex flex-wrap gap-4 mt-8"><Link to="/company-signup" className="bg-foreground text-background px-6 py-4 font-semibold">Get started</Link><Link to="/pricing" className="border border-current px-6 py-4 font-semibold">View pricing</Link></div></div><img src="https://images.unsplash.com/photo-1460925895917-afdab827c52f?auto=format&fit=crop&w=1600&q=82" alt="HR data & reporting workplace" className="w-full h-full min-h-[320px] object-cover"/></section><section className="px-[6vw] py-24"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight mb-12">Explore the capabilities</h2><div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">{features.map((f,i)=><article key={f.title} className="border-t border-border py-8"><p className="text-3xl text-muted-foreground mb-6">{String(i+1).padStart(2,'0')}</p><h3 className="text-2xl font-semibold">{f.title}</h3><p className="mt-4 text-muted-foreground leading-relaxed">{f.description}</p></article>)}</div></section><section className="bg-neutral-950 text-white px-[6vw] py-20 flex flex-wrap justify-between items-center gap-8"><h2 className="text-4xl md:text-5xl font-semibold">Explore BlumeByte HR.</h2><Link to="/platform-overview" className="border border-white px-6 py-4">Platform overview</Link></section></main><PublicFooter/></div>}
