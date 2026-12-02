import { Link } from 'react-router';
import { PublicNavbar, PublicFooter } from '../components/PublicNavFooter';
const features = [
  {
    "title": "Goal Setting & OKRs",
    "description": "Set and cascade individual, team, and company goals aligned with strategic objectives."
  },
  {
    "title": "360° Performance Reviews",
    "description": "Conduct structured reviews with customisable templates, ratings, and multi-rater feedback."
  },
  {
    "title": "Continuous Feedback",
    "description": "Enable real-time feedback and recognition — no more waiting for the annual review cycle."
  },
  {
    "title": "1-on-1 Meeting Notes",
    "description": "Schedule, track, and document regular manager check-ins with structured agendas."
  },
  {
    "title": "Recognition & Rewards",
    "description": "Celebrate wins, nominate peers, and spotlight high performers across your organisation."
  },
  {
    "title": "Performance Analytics",
    "description": "Identify top talent, spot performance gaps, and make data-driven promotion decisions."
  },
  {
    "title": "Rating Calibration",
    "description": "Standardise ratings across departments to ensure fair, consistent performance evaluations."
  },
  {
    "title": "Automated Review Cycles",
    "description": "Schedule and launch review campaigns on a defined cadence — quarterly, biannual, or annual."
  },
  {
    "title": "Team Performance View",
    "description": "Managers get a clear view of their team's progress, completion rates, and top performers."
  }
];
export default function PerformanceManagementPage(){return <div className="min-h-screen public-page-bg hr-editorial"><PublicNavbar/><main><section className="grid lg:grid-cols-2 border-b border-border"><div className="px-[6vw] py-24 flex flex-col justify-center"><p className="uppercase tracking-widest text-sm mb-6">Our platform</p><h1 className="text-5xl md:text-7xl font-semibold tracking-tight">Performance management</h1><p className="mt-6 text-lg text-muted-foreground">Explore performance management tools for your HR team and workforce.</p><div className="flex flex-wrap gap-4 mt-8"><Link to="/company-signup" className="bg-foreground text-background px-6 py-4 font-semibold">Get started</Link><Link to="/pricing" className="border border-current px-6 py-4 font-semibold">View pricing</Link></div></div><img src="https://images.unsplash.com/photo-1552664730-d307ca884978?auto=format&fit=crop&w=1600&q=82" alt="Performance management workplace" className="w-full h-full min-h-[320px] object-cover"/></section><section className="px-[6vw] py-24"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight mb-12">Explore the capabilities</h2><div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">{features.map((f,i)=><article key={f.title} className="border-t border-border py-8"><p className="text-3xl text-muted-foreground mb-6">{String(i+1).padStart(2,'0')}</p><h3 className="text-2xl font-semibold">{f.title}</h3><p className="mt-4 text-muted-foreground leading-relaxed">{f.description}</p></article>)}</div></section><section className="bg-neutral-950 text-white px-[6vw] py-20 flex flex-wrap justify-between items-center gap-8"><h2 className="text-4xl md:text-5xl font-semibold">Explore BlumeByte HR.</h2><Link to="/platform-overview" className="border border-white px-6 py-4">Platform overview</Link></section></main><PublicFooter/></div>}
