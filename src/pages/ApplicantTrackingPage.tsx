import { Link } from 'react-router';
import { PublicNavbar, PublicFooter } from '../components/PublicNavFooter';
const features = [
  {
    "title": "Multi-Board Job Posting",
    "description": "Post openings to major job boards with one click and consolidate all applications."
  },
  {
    "title": "Candidate Pipeline",
    "description": "Track candidates through every stage from application to offer with drag-and-drop."
  },
  {
    "title": "Interview Scheduling",
    "description": "Coordinate interviews with automated scheduling, reminders, and calendar sync."
  },
  {
    "title": "Resume Parsing",
    "description": "Automatically extract and organise candidate information from uploaded resumes."
  },
  {
    "title": "Candidate Communication",
    "description": "Send templated emails, keep candidates informed, and log all correspondence."
  },
  {
    "title": "Collaborative Hiring",
    "description": "Collect structured feedback, scorecards, and team votes on every candidate."
  },
  {
    "title": "Job Requisition Management",
    "description": "Control headcount approvals and budget before a single job goes live."
  },
  {
    "title": "Hiring Analytics",
    "description": "Track time-to-hire, source quality, pipeline conversion, and cost-per-hire."
  },
  {
    "title": "Offer Letter Automation",
    "description": "Generate, send, and track signed offer letters without leaving the platform."
  }
];
export default function ApplicantTrackingPage(){return <div className="min-h-screen public-page-bg hr-editorial"><PublicNavbar/><main><section className="grid lg:grid-cols-2 border-b border-border"><div className="px-[6vw] py-24 flex flex-col justify-center"><p className="uppercase tracking-widest text-sm mb-6">Our platform</p><h1 className="text-5xl md:text-7xl font-semibold tracking-tight">Applicant tracking</h1><p className="mt-6 text-lg text-muted-foreground">Explore applicant tracking tools for your HR team and workforce.</p><div className="flex flex-wrap gap-4 mt-8"><Link to="/company-signup" className="bg-foreground text-background px-6 py-4 font-semibold">Get started</Link><Link to="/pricing" className="border border-current px-6 py-4 font-semibold">View pricing</Link></div></div><img src="https://images.unsplash.com/photo-1560472354-b33ff0c44a43?auto=format&fit=crop&w=1600&q=82" alt="Applicant tracking workplace" className="w-full h-full min-h-[320px] object-cover"/></section><section className="px-[6vw] py-24"><h2 className="text-4xl md:text-6xl font-semibold tracking-tight mb-12">Explore the capabilities</h2><div className="grid md:grid-cols-2 lg:grid-cols-3 gap-8">{features.map((f,i)=><article key={f.title} className="border-t border-border py-8"><p className="text-3xl text-muted-foreground mb-6">{String(i+1).padStart(2,'0')}</p><h3 className="text-2xl font-semibold">{f.title}</h3><p className="mt-4 text-muted-foreground leading-relaxed">{f.description}</p></article>)}</div></section><section className="bg-neutral-950 text-white px-[6vw] py-20 flex flex-wrap justify-between items-center gap-8"><h2 className="text-4xl md:text-5xl font-semibold">Explore BlumeByte HR.</h2><Link to="/platform-overview" className="border border-white px-6 py-4">Platform overview</Link></section></main><PublicFooter/></div>}
