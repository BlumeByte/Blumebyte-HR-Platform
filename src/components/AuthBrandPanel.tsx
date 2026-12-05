import React from 'react';
import { Link } from 'react-router';
import { ArrowLeft, CheckCircle } from 'lucide-react';
import logoImage from 'figma:asset/fc8bfa36a5c8bac46710f5cb76c2233c090fc8f2.png';

interface AuthBrandPanelProps {
  eyebrow: string;
  title: React.ReactNode;
  subtitle: string;
  image: { src: string; alt: string };
  features: string[];
}

/** Green brand panel shown beside the sign-in and sign-up forms on large screens. */
export function AuthBrandPanel({ eyebrow, title, subtitle, image, features }: AuthBrandPanelProps) {
  return (
    <aside className="hr-welcome-banner auth-fit-panel relative hidden lg:flex lg:sticky lg:top-0 lg:h-dvh flex-col justify-between gap-6 overflow-hidden p-10 xl:p-12 text-white" aria-label="About Blumebyte HR">
      <div className="pointer-events-none absolute -top-40 -right-40 h-96 w-96 rounded-full bg-[#f0c35a]/10 blur-3xl" />
      <div className="relative flex items-center justify-between gap-4">
        <Link to="/" aria-label="Blumebyte home" className="flex items-center gap-3">
          <img src={logoImage} alt="Blumebyte" className="h-9 w-auto brightness-0 invert" />
          <span className="rounded-full border border-white/25 px-2.5 py-0.5 text-xs font-semibold tracking-wider text-white/80">HR</span>
        </Link>
        <Link to="/" className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-3.5 py-1.5 text-sm font-medium text-white/90 transition-colors hover:bg-white/10 hover:text-white">
          <ArrowLeft className="h-4 w-4" />Back to home
        </Link>
      </div>
      <div className="relative max-w-xl">
        <span className="inline-flex rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-wider text-[#f0c35a]">{eyebrow}</span>
        <h1 className="mt-6 text-[clamp(2rem,4.2vh+1rem,3.25rem)] leading-[1.08]">{title}</h1>
        <p className="mt-4 max-w-lg text-base leading-7 text-white/80">{subtitle}</p>
        <img className="auth-fit-photo mt-6 h-[clamp(7rem,22vh,12rem)] w-full rounded-2xl object-cover" src={image.src} alt={image.alt} />
        <div className="auth-fit-features mt-6 grid max-w-lg grid-cols-2 gap-3">
          {features.map(feature => (
            <div key={feature} className="flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2.5 text-sm text-white/90">
              <CheckCircle className="h-4 w-4 shrink-0 text-[#f0c35a]" aria-hidden="true" />{feature}
            </div>
          ))}
        </div>
      </div>
      <div className="relative flex items-center justify-between border-t border-white/15 pt-5 text-sm text-white/70">
        <span>Simplify HR. Empower your team.</span><span>hr.blumebyte.com</span>
      </div>
    </aside>
  );
}

/** Small "Back to home" link above the form, for screens where the brand panel is hidden. */
export function AuthBackHome({ className = '' }: { className?: string }) {
  return (
    <Link to="/" className={`inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground lg:hidden ${className}`}>
      <ArrowLeft className="h-4 w-4" />Back to home
    </Link>
  );
}
