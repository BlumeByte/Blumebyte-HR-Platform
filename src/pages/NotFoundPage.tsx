import { useLocation } from 'react-router';
import { MarketingShell } from '../components/marketing/ProductPage';
import { Container, Eyebrow, PrimaryCta, SecondaryCta, Section } from '../components/marketing/kit';

export default function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <MarketingShell title="Page not found">
      <Section tone="cream">
        <Container className="max-w-2xl text-center">
          <Eyebrow>404</Eyebrow>
          <h1 className="bb-display text-4xl md:text-5xl leading-tight">We couldn't find that page</h1>
          <p className="mt-5 text-lg bb-muted leading-relaxed break-words">
            Nothing lives at <code className="rounded bg-black/5 px-1.5 py-0.5 text-base">{pathname}</code>. The link may be old or mistyped.
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-3">
            <PrimaryCta to="/">Go to the homepage</PrimaryCta>
            <SecondaryCta to="/login">Sign in</SecondaryCta>
          </div>
        </Container>
      </Section>
    </MarketingShell>
  );
}
