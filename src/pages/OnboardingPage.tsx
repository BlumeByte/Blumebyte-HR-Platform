import { Link } from 'react-router';
import { PublicNavbar, PublicFooter } from '../components/PublicNavFooter';
const features = [
  {
    "title": "Onboarding Checklists",
    "description": "Guide new hires step-by-step with role-specific, customisable onboarding plans."
  },
  {
    "title": "Digital Paperwork",
    "description": "Complete all employment documents electronically before the employee's first day."
  },
  {
    "title": "Equipment Tracking",
    "description": "Manage device assignments, access credentials, and IT setup automatically."
  },
  {
    "title": "Training Scheduler",
    "description": "Plan and track orientation sessions, department introductions, and training modules."
  },
  {
    "title": "Buddy & Mentor System",
    "description": "Automatically assign mentors and buddies to help new hires settle in quickly."
  },
  {
    "title": "Culture Integration",
    "description": "Share company values, team norms, and important resources with every new joiner."
  },
  {
    "title": "Automated Workflows",
    "description": "Trigger tasks for IT, HR, and managers the moment a new hire is added to the system."
  },
  {
    "title": "Compliance Documents",
    "description": "Ensure all required employment contracts and compliance forms are signed on time."
  },
  {
    "title": "New Hire Check-ins",
    "description": "Schedule automatic 30/60/90-day check-in surveys to track onboarding health."
  }
];
export default function OnboardingPage(){return <div className="min-h-screen public-page-bg hr-editorial"><PublicNavbar/><main><section className="grid lg:grid-cols-2 border-b border-border"><div className="px-[6vw] py-24 flex flex-col justify-center"><p className="uppercase tracking-widest text-sm mb-6">Our platform</p><h1 className="text-5xl md:text-7xl font-semibold tracking-tight">Onboarding</h1><p className="mt-6 text-lg text-muted-foreground">Explore onboarding tools for your HR team and workforce.</p><div className="flex flex-wrap gap-4 mt-8"><Link to="/company-signup" className="bg-foreground text-background px-6 py-4 font-semibold">Get started</Link><Link to="/pricing" className="border border-current px-6 py-4 font-semibold">View pricing</Link></div></div><img src="https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=1600&q=82" alt="Onboarding workplace" className="w-full h-full min-h-[320px] object-cover"/></section><section className="px-[6vw] py-24"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight mb-12">Explore the capabilities</h2><div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">{features.map((f,i)=><article key={f.title} className="border-t border-border py-8"><p className="text-3xl text-muted-foreground mb-6">{String(i+1).padStart(2,'0')}</p><h3 className="text-2xl font-semibold">{f.title}</h3><p className="mt-4 text-muted-foreground leading-relaxed">{f.description}</p></article>)}</div></section><section className="bg-neutral-950 text-white px-[6vw] py-20 flex flex-wrap justify-between items-center gap-8"><h2 className="text-4xl md:text-5xl font-semibold">Explore BlumeByte HR.</h2><Link to="/platform-overview" className="border border-white px-6 py-4">Platform overview</Link></section></main><PublicFooter/></div>}
