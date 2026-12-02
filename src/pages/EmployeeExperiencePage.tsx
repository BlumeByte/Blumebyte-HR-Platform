import { Link } from 'react-router';
import { PublicNavbar, PublicFooter } from '../components/PublicNavFooter';
const features = [
  {
    "title": "Pulse Surveys",
    "description": "Measure employee sentiment with short, frequent surveys and track trends over time."
  },
  {
    "title": "Continuous Feedback",
    "description": "Enable peer-to-peer and manager feedback at any time — not just at review time."
  },
  {
    "title": "Recognition & Rewards",
    "description": "Create a culture of appreciation with public shout-outs, badges, and rewards."
  },
  {
    "title": "Company Announcements",
    "description": "Share company news, updates, and milestones with your entire team instantly."
  },
  {
    "title": "Career Development Plans",
    "description": "Support growth with personalised development paths, goals, and learning tracks."
  },
  {
    "title": "Employee Directory",
    "description": "Connect your team with a searchable directory, org chart, and colleague profiles."
  },
  {
    "title": "Engagement Analytics",
    "description": "Turn survey and feedback data into actionable insights for HR and leadership."
  },
  {
    "title": "Wellbeing Tracking",
    "description": "Monitor workload, stress indicators, and overall employee health across the organisation."
  },
  {
    "title": "Milestone Celebrations",
    "description": "Automatically celebrate birthdays, anniversaries, and career milestones team-wide."
  }
];
export default function EmployeeExperiencePage(){return <div className="min-h-screen public-page-bg hr-editorial"><PublicNavbar/><main><section className="grid lg:grid-cols-2 border-b border-border"><div className="px-[6vw] py-24 flex flex-col justify-center"><p className="uppercase tracking-widest text-sm mb-6">Our platform</p><h1 className="text-5xl md:text-7xl font-semibold tracking-tight">Employee experience</h1><p className="mt-6 text-lg text-muted-foreground">Explore employee experience tools for your HR team and workforce.</p><div className="flex flex-wrap gap-4 mt-8"><Link to="/company-signup" className="bg-foreground text-background px-6 py-4 font-semibold">Get started</Link><Link to="/pricing" className="border border-current px-6 py-4 font-semibold">View pricing</Link></div></div><img src="https://images.unsplash.com/photo-1528605248644-14dd04022da1?auto=format&fit=crop&w=1600&q=82" alt="Employee experience workplace" className="w-full h-full min-h-[320px] object-cover"/></section><section className="px-[6vw] py-24"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight mb-12">Explore the capabilities</h2><div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">{features.map((f,i)=><article key={f.title} className="border-t border-border py-8"><p className="text-3xl text-muted-foreground mb-6">{String(i+1).padStart(2,'0')}</p><h3 className="text-2xl font-semibold">{f.title}</h3><p className="mt-4 text-muted-foreground leading-relaxed">{f.description}</p></article>)}</div></section><section className="bg-neutral-950 text-white px-[6vw] py-20 flex flex-wrap justify-between items-center gap-8"><h2 className="text-4xl md:text-5xl font-semibold">Explore BlumeByte HR.</h2><Link to="/platform-overview" className="border border-white px-6 py-4">Platform overview</Link></section></main><PublicFooter/></div>}
