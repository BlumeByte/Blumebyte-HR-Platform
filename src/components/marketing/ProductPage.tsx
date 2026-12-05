import { useEffect } from 'react';
import { PublicNavbar, PublicFooter } from '../PublicNavFooter';
import { PRODUCT_PAGES } from '../../lib/marketing-content';
import { Container, CtaBand, Eyebrow, Faq, FeatureRow, PhotoFrame, PREVIEWS, PrimaryCta, RelatedLinks, RoleColumns, SecondaryCta, Section, SectionIntro } from './kit';

export function MarketingShell({ children, title }: { children: React.ReactNode; title?: string }) {
  useEffect(() => {
    if (title) document.title = `${title} · Blumebyte HR`;
  }, [title]);
  return (
    <div className="bb-site min-h-screen">
      <PublicNavbar />
      <main>{children}</main>
      <PublicFooter />
    </div>
  );
}

export default function ProductPage({ slug }: { slug: keyof typeof PRODUCT_PAGES }) {
  const c = PRODUCT_PAGES[slug];
  const HeroPreview = PREVIEWS[c.heroPreview];
  return (
    <MarketingShell title={c.eyebrow}>
      <section className="bb-tone-cream pt-14 pb-24 md:pt-20 md:pb-32">
        <Container className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr]">
          <div>
            <Eyebrow>{c.eyebrow}</Eyebrow>
            <h1 className="bb-display text-4xl sm:text-5xl lg:text-[3.6rem] leading-[1.06]">{c.title}</h1>
            <p className="mt-6 max-w-xl text-lg md:text-xl bb-muted leading-relaxed">{c.intro}</p>
            <div className="mt-9 flex flex-wrap gap-3">
              <PrimaryCta />
              <SecondaryCta to="/pricing">See pricing</SecondaryCta>
            </div>
          </div>
          <PhotoFrame img={c.heroImg} alt="" eager className="ml-4 sm:ml-10"><HeroPreview /></PhotoFrame>
        </Container>
      </section>

      <Section tone="forest">
        <Container className="grid gap-8 lg:grid-cols-[1fr_1.2fr] lg:gap-20">
          <h2 className="bb-display text-3xl md:text-[2.6rem] leading-[1.12]">{c.problem.title}</h2>
          <p className="text-lg md:text-xl bb-muted leading-relaxed self-end">{c.problem.body}</p>
        </Container>
      </Section>

      <Section tone="white">
        <Container className="space-y-24 md:space-y-32">
          {c.features.map((f, i) => <FeatureRow key={f.title} {...f} reverse={i % 2 === 1} />)}
        </Container>
      </Section>

      <Section tone="sage">
        <Container>
          <SectionIntro eyebrow="Built for everyone involved" title="Better for HR, managers and employees." />
          <RoleColumns items={c.roles} />
        </Container>
      </Section>

      <Section tone="cream">
        <Container className="grid gap-12 lg:grid-cols-[1fr_1.6fr]">
          <SectionIntro eyebrow="Questions" title="Common questions" body="Can’t find what you need? Our team is happy to walk you through it." />
          <Faq items={c.faqs} />
        </Container>
      </Section>

      <Section tone="white">
        <Container>
          <SectionIntro eyebrow="Works together" title="Part of one connected HR system." />
          <RelatedLinks links={c.related} />
        </Container>
      </Section>

      <CtaBand />
    </MarketingShell>
  );
}
