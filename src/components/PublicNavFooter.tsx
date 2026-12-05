import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from './ui/button';
import {
  Menu, X, ChevronDown, ChevronUp,
  BarChart3, FileText, Clock, DollarSign, Trophy, Award,
  UserCheck, Users, Heart, Building2, GraduationCap, Zap,
  Sparkles, Globe, Shield, Target, Book, Video, Calendar,
  Briefcase,
} from 'lucide-react';
import logoImage from 'figma:asset/fc8bfa36a5c8bac46710f5cb76c2233c090fc8f2.png';
import { PublicLanguageButton } from './PublicLanguageButton';
import { openCookieSettings } from '../lib/cookie-consent';

type PublicMenuSection = {
  title: string;
  items: Array<{
    name: string;
    icon: React.ElementType;
    description?: string;
    path: string;
  }>;
};

// ─── Desktop dropdown data ────────────────────────────────────────────────────
const platformMenu: PublicMenuSection[] = [
  {
    title: 'Core Platform',
    items: [
      { name: 'Platform Overview', icon: BarChart3, description: 'Complete HR management solution', path: '/platform-overview' },
      { name: 'HR Data & Reporting', icon: FileText, description: 'Advanced analytics and insights', path: '/hr-data-reporting' },
      { name: 'Time & Attendance', icon: Clock, description: 'Clock in/out and time tracking', path: '/time-attendance' },
    ],
  },
  {
    title: 'Workforce Management',
    items: [
      { name: 'Payroll', icon: DollarSign, description: 'Streamlined payroll processing', path: '/payroll' },
      { name: 'Performance Management', icon: Trophy, description: 'Track and improve performance', path: '/performance-management' },
      { name: 'Compensation', icon: Award, description: 'Manage pay grades and bonuses', path: '/compensation' },
    ],
  },
  {
    title: 'Talent & Growth',
    items: [
      { name: 'Applicant Tracking', icon: UserCheck, description: 'Recruit and hire top talent', path: '/applicant-tracking' },
      { name: 'Onboarding', icon: Users, description: 'Seamless new hire experience', path: '/onboarding' },
      { name: 'Employee Experience', icon: Heart, description: 'Boost engagement and satisfaction', path: '/employee-experience' },
    ],
  },
];

const solutionsMenu: PublicMenuSection[] = [
  {
    title: 'By industry',
    items: [
      { name: 'Construction', icon: Building2, description: 'Site attendance and overtime', path: '/industry/construction' },
      { name: 'Education', icon: GraduationCap, description: 'Staff across terms and campuses', path: '/industry/education' },
      { name: 'Finance', icon: DollarSign, description: 'Controls, approvals and audit trails', path: '/industry/finance' },
    ],
  },
  {
    title: '\u00a0',
    items: [
      { name: 'Healthcare', icon: Heart, description: 'Shift teams and leave cover', path: '/industry/healthcare' },
      { name: 'Manufacturing', icon: Briefcase, description: 'Shift work and safety training', path: '/industry/manufacturing' },
      { name: 'Technology', icon: Zap, description: 'Hiring and growth for scaling teams', path: '/industry/technology' },
    ],
  },
  {
    title: 'Explore',
    items: [
      { name: 'All features', icon: Sparkles, description: 'Everything in one platform', path: '/features' },
      { name: 'Integrations', icon: Globe, description: 'Connect the tools you use', path: '/integrations' },
      { name: 'Security', icon: Shield, description: 'How we protect your data', path: '/security-policy' },
    ],
  },
];

const resourcesMenu: PublicMenuSection[] = [
  {
    title: 'Learn',
    items: [
      { name: 'Resource library', icon: Book, description: 'Guides, templates and HR glossary', path: '/resources' },
      { name: 'Video tutorials', icon: Video, description: 'Step-by-step product walkthroughs', path: 'https://www.youtube.com/@BlumeByte' },
    ],
  },
  {
    title: 'Company',
    items: [
      { name: 'Job openings', icon: Briefcase, description: 'Roles posted by Blumebyte customers', path: '/hirings' },
      { name: 'Pricing', icon: Target, description: 'Simple per-employee plans', path: '/pricing' },
    ],
  },
  {
    title: 'Trust',
    items: [
      { name: 'Privacy policy', icon: FileText, description: 'How we handle personal data', path: '/privacy-policy' },
      { name: 'Security', icon: Shield, description: 'Access control, 2FA and audit logs', path: '/security-policy' },
    ],
  },
];

// ─── Desktop Dropdown ─────────────────────────────────────────────────────────
function DesktopDropdown({ label, content, open, onToggle, onClose }: { label: string; content: PublicMenuSection[]; open: boolean; onToggle: () => void; onClose: () => void }) {
 const id = React.useId();
 return <div onKeyDown={e => { if(e.key === 'Escape') { onClose(); document.getElementById(id+'-trigger')?.focus(); } }}>
 <button id={id+'-trigger'} aria-expanded={open} aria-controls={id} onClick={onToggle} className="flex items-center gap-1.5 px-3 py-3 text-[15px] font-medium text-foreground hover:text-[var(--bb-leaf,inherit)]">{label}<ChevronDown className="h-4 w-4"/></button>
 {open && <div id={id} className="absolute top-full inset-x-0 bg-[var(--bb-surface,var(--background))] text-foreground border-y border-[var(--bb-line,var(--border))] shadow-xl px-[6vw] py-8 max-h-[75dvh] overflow-y-auto">
 <div className="grid grid-cols-3 gap-8">{content.map(section=><section key={section.title}><h3 className="text-xs uppercase tracking-widest text-muted-foreground mb-5">{section.title}</h3><ul className="space-y-1">{section.items.map(item=><li key={item.name}><Link to={item.path} target={item.path.startsWith('http') ? '_blank' : undefined} rel={item.path.startsWith('http') ? 'noreferrer' : undefined} onClick={onClose} className="flex gap-3 rounded-xl p-3 hover:bg-[var(--bb-sage,#f4f4f5)] text-foreground"><item.icon className="w-5 h-5 shrink-0 mt-0.5 text-[var(--bb-leaf,currentColor)]"/><span><span className="block font-medium">{item.name}</span>{item.description && <span className="block text-sm text-muted-foreground">{item.description}</span>}</span></Link></li>)}</ul></section>)}</div></div>}
 </div>;
}

// ─── Mobile accordion section ─────────────────────────────────────────────────
function MobileSection({
  label,
  content,
  onNavigate,
}: {
  label: string;
  content: PublicMenuSection[];
  onNavigate: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button
        className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium text-gray-700 dark:text-slate-100 hover:text-foreground dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-white/10 rounded-md transition-colors"
        onClick={() => setOpen((v) => !v)}
      >
        {label}
        {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
      </button>
      {open && (
        <div className="pl-4 pb-1 space-y-0.5">
          {content.map((section, i) => (
            <div key={i} className="mt-2">
              <p className="text-[10px] font-semibold text-gray-400 dark:text-slate-400 uppercase tracking-wider px-3 mb-1">
                {section.title}
              </p>
              {section.items.map((item, j) => (
                <button
                  key={j}
                  onClick={() => onNavigate(item.path)}
                  className="w-full flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground dark:text-slate-300 hover:text-foreground dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-white/10 rounded-md transition-colors"
                >
                  <item.icon className="h-4 w-4 shrink-0" />
                  {item.name}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Public Navbar ─────────────────────────────────────────────────────────────
export function PublicNavbar() {
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeMenu,setActiveMenu] = useState<string | null>(null);
  const navRef = React.useRef<HTMLElement>(null);
  React.useEffect(() => { const close = (e: PointerEvent) => { if (!navRef.current?.contains(e.target as Node)) { setActiveMenu(null); setMobileOpen(false); } }; document.addEventListener("pointerdown",close); return () => document.removeEventListener("pointerdown",close); }, []);

  const go = (path: string) => { if (path.startsWith('http')) window.open(path, '_blank', 'noopener'); else navigate(path); setMobileOpen(false); };

  return (
    <nav ref={navRef} className="public-editorial-nav sticky top-0 z-50 bg-[var(--bb-cream,var(--background))]/95 backdrop-blur text-foreground border-b border-[var(--bb-line,var(--border))]">
      <div className="w-full mx-auto px-4 sm:px-6 lg:px-10 2xl:px-16">
        <div className="flex justify-between items-center h-20">
          {/* Logo + desktop nav */}
          <div className="flex items-center gap-8">
            <Link to="/" aria-label="BlumeByte HR home" className="shrink-0"><img src={logoImage} alt="BlumeByte HR" className="h-8 dark:invert" /></Link>
            <div className="hidden lg:flex items-center gap-1">
              <DesktopDropdown label="Product" content={platformMenu} open={activeMenu === 'platformMenu'} onToggle={() => setActiveMenu(v => v === 'platformMenu' ? null : 'platformMenu')} onClose={() => setActiveMenu(null)} />
              <DesktopDropdown label="Solutions" content={solutionsMenu} open={activeMenu === 'solutionsMenu'} onToggle={() => setActiveMenu(v => v === 'solutionsMenu' ? null : 'solutionsMenu')} onClose={() => setActiveMenu(null)} />
              <DesktopDropdown label="Resources" content={resourcesMenu} open={activeMenu === 'resourcesMenu'} onToggle={() => setActiveMenu(v => v === 'resourcesMenu' ? null : 'resourcesMenu')} onClose={() => setActiveMenu(null)} />
              <button
                onClick={() => navigate('/pricing')}
                className="px-3 py-2 text-[15px] font-medium text-foreground hover:text-[var(--bb-leaf,inherit)] transition-colors"
              >
                Pricing
              </button>
              <button
                onClick={() => navigate('/hirings')}
                className="px-3 py-2 text-[15px] font-medium text-foreground hover:text-[var(--bb-leaf,inherit)] transition-colors"
              >
                Job openings
              </button>
            </div>
          </div>

          {/* Desktop CTA + mobile hamburger */}
          <div className="flex items-center gap-2">
            <div className="hidden lg:flex gap-3">
              <Link to="/login" className="px-4 py-2.5 text-[15px] font-medium hover:text-[var(--bb-leaf,inherit)]">Sign in</Link>
              <Link to="/company-signup" className="bb-btn bb-btn-primary !py-2.5 !px-5">Get started</Link>
            </div>
            <button
              className="lg:hidden p-2 rounded-md text-gray-700 dark:text-slate-100 hover:text-foreground dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label="Toggle menu" aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile menu drawer – full-width below the nav bar */}
      {mobileOpen && (
        <div className="public-mobile-menu lg:hidden border-t border-mint-green/20 dark:border-white/10 bg-white dark:bg-neutral-900 shadow-lg w-full">
          <div className="px-4 py-3 space-y-1 max-h-[calc(100vh-4rem)] overflow-y-auto">
            <MobileSection label="Product" content={platformMenu} onNavigate={go} />
            <MobileSection label="Solutions" content={solutionsMenu} onNavigate={go} />
            <MobileSection label="Resources" content={resourcesMenu} onNavigate={go} />
            <button
              onClick={() => go('/pricing')}
              className="w-full text-left px-3 py-2.5 text-sm font-medium text-gray-700 dark:text-slate-100 hover:text-foreground dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-white/10 rounded-md transition-colors"
            >
              Pricing
            </button>
            <button
              onClick={() => go('/hirings')}
              className="w-full text-left px-3 py-2.5 text-sm font-medium text-gray-700 dark:text-slate-100 hover:text-foreground dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-white/10 rounded-md transition-colors flex items-center gap-2"
            >
              <Briefcase className="h-4 w-4" />
              Job openings
            </button>
            <div className="border-t pt-3 mt-2 flex flex-col gap-2">
              <Button
                variant="ghost"
                className="w-full justify-start"
                onClick={() => go('/login')}
              >
                Sign In
              </Button>
              <Button
                className="w-full bg-foreground text-background hover:opacity-90"
                onClick={() => go('/company-signup')}
              >
                Get Started
              </Button>
            </div>
          </div>
        </div>
      )}
    </nav>
  );
}

// ─── Public Footer ─────────────────────────────────────────────────────────────
export function PublicFooter() {
  const cols: { title: string; links: [string, string][] }[] = [
    { title: 'Product', links: [['Platform overview', '/platform-overview'], ['Payroll', '/payroll'], ['Time & attendance', '/time-attendance'], ['Applicant tracking', '/applicant-tracking'], ['Performance', '/performance-management'], ['HR reporting', '/hr-data-reporting']] },
    { title: 'Solutions', links: [['Healthcare', '/industry/healthcare'], ['Education', '/industry/education'], ['Construction', '/industry/construction'], ['Technology', '/industry/technology'], ['Finance', '/industry/finance']] },
    { title: 'Resources', links: [['Resource library', '/resources'], ['Video tutorials', 'https://www.youtube.com/@BlumeByte'], ['Job openings', '/hirings'], ['Pricing', '/pricing'], ['Integrations', '/integrations']] },
    { title: 'Legal', links: [['Privacy policy', '/privacy-policy'], ['Terms of service', '/terms-conditions'], ['Security', '/security-policy']] },
  ];
  return (
    <>
      <footer className="public-footer public-editorial-footer bg-[#14261f] text-[#e9e5da]">
        <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-8 py-16">
          <div className="grid gap-12 lg:grid-cols-[1.3fr_repeat(4,1fr)]">
            <div>
              <Link to="/" aria-label="Blumebyte HR home"><img src={logoImage} alt="Blumebyte HR" className="h-8 mb-5 invert" /></Link>
              <p className="text-sm leading-relaxed text-[#e9e5da]/75 max-w-xs">People software for growing businesses across Africa and beyond. Records, leave, attendance, payroll, hiring and performance in one place.</p>
              <Link to="/company-signup" className="mt-6 inline-flex rounded-full bg-[#f4f1e8] px-5 py-2.5 text-sm font-semibold text-[#1f3d31] hover:bg-white">Get started</Link>
            </div>
            {cols.map(c => (
              <div key={c.title}>
                <h3 className="mb-4 text-sm font-semibold text-white">{c.title}</h3>
                <ul className="space-y-2.5 text-sm text-[#e9e5da]/75">
                  {c.links.map(([label, to]) => (
                    <li key={label}>{to.startsWith('http')
                      ? <a href={to} target="_blank" rel="noreferrer" className="hover:text-white">{label}</a>
                      : <Link to={to} className="hover:text-white">{label}</Link>}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <div className="mt-14 flex flex-col items-center justify-between gap-4 border-t border-white/15 pt-8 text-sm text-[#e9e5da]/65 md:flex-row">
            <div className="flex flex-col items-center gap-2 md:flex-row md:gap-5">
              <p>© {new Date().getFullYear()} Blumebyte. All rights reserved.</p>
              <button type="button" onClick={openCookieSettings} className="underline-offset-2 hover:text-white hover:underline">Cookie settings</button>
            </div>
            <a href="https://www.youtube.com/@BlumeByte" target="_blank" rel="noreferrer" aria-label="Blumebyte on YouTube" className="inline-flex items-center gap-2 hover:text-white">
              <svg className="h-5 w-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z" /></svg>
              YouTube
            </a>
          </div>
        </div>
      </footer>
      <PublicLanguageButton />
    </>
  );
}
