import React from 'react';
import { Link } from 'react-router';
import { MarketingShell } from './ProductPage';
import { Container } from './kit';

/**
 * Legal document content. Each block is a paragraph, unless it starts with
 * "- " (a bullet). Consecutive bullets are grouped into one list. Inline
 * links use [text](url) and email addresses are linked automatically.
 */
export interface LegalSection {
  id: string;
  title: string;
  blocks: string[];
}

export interface LegalDocument {
  title: string;
  summary: string;
  updated: string;
  sections: LegalSection[];
}

const LEGAL_LINKS = [
  { to: '/privacy-policy', label: 'Privacy Policy' },
  { to: '/terms-conditions', label: 'Terms of Service' },
  { to: '/security-policy', label: 'Security' },
];

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(/(\[[^\]]+\]\([^)]+\)|[\w.+-]+@blumebyte\.com)/g);
  return parts.map((part, i) => {
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) {
      const [, label, href] = link;
      return href.startsWith('/')
        ? <Link key={i} to={href} className="bb-textlink">{label}</Link>
        : <a key={i} href={href} target="_blank" rel="noreferrer" className="bb-textlink">{label}</a>;
    }
    if (/^[\w.+-]+@blumebyte\.com$/.test(part)) return <a key={i} href={`mailto:${part}`} className="bb-textlink">{part}</a>;
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

function renderBlocks(blocks: string[]) {
  const out: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (!list.length) return;
    out.push(
      <ul key={`l${out.length}`} className="my-4 list-disc space-y-2 pl-6 marker:text-[var(--bb-leaf)]">
        {list.map((item, i) => <li key={i}>{renderInline(item)}</li>)}
      </ul>,
    );
    list = [];
  };
  blocks.forEach(block => {
    if (block.startsWith('- ')) {
      list.push(block.slice(2));
      return;
    }
    flush();
    out.push(<p key={`p${out.length}`} className="my-4">{renderInline(block)}</p>);
  });
  flush();
  return out;
}

export function LegalPage({ doc, current }: { doc: LegalDocument; current: string }) {
  return (
    <MarketingShell title={doc.title}>
      <section className="bb-tone-cream border-b border-[var(--bb-line)] pt-14 pb-12 md:pt-20">
        <Container className="max-w-4xl">
          <nav aria-label="Legal documents" className="mb-8 flex flex-wrap gap-2">
            {LEGAL_LINKS.map(l => (
              <Link
                key={l.to}
                to={l.to}
                aria-current={l.to === current ? 'page' : undefined}
                className={`rounded-full border px-4 py-1.5 text-sm font-medium transition-colors ${l.to === current ? 'border-[var(--bb-forest)] bg-[var(--bb-forest)] text-white' : 'border-[var(--bb-line)] hover:border-[var(--bb-leaf)]'}`}
              >
                {l.label}
              </Link>
            ))}
          </nav>
          <h1 className="bb-display text-4xl sm:text-5xl leading-[1.08]">{doc.title}</h1>
          <p className="mt-5 max-w-2xl text-lg bb-muted leading-relaxed">{doc.summary}</p>
          <p className="mt-4 text-sm bb-muted">Last updated: {doc.updated}</p>
        </Container>
      </section>

      <section className="bb-tone-white py-14 md:py-20">
        <Container className="grid max-w-6xl gap-12 lg:grid-cols-[240px_minmax(0,1fr)]">
          <aside className="hidden lg:block">
            <div className="sticky top-28">
              <p className="bb-eyebrow mb-3">On this page</p>
              <ol className="space-y-2 text-sm">
                {doc.sections.map((s, i) => (
                  <li key={s.id}>
                    <a href={`#${s.id}`} className="bb-muted hover:text-[var(--bb-leaf)]">{i + 1}. {s.title}</a>
                  </li>
                ))}
              </ol>
            </div>
          </aside>
          <article className="max-w-3xl text-[16px] leading-[1.75]">
            {doc.sections.map((s, i) => (
              <section key={s.id} id={s.id} className="scroll-mt-28 border-b border-[var(--bb-line)] py-8 first:pt-0 last:border-0">
                <h2 className="bb-display text-2xl md:text-[1.75rem] leading-snug">{i + 1}. {s.title}</h2>
                <div className="bb-legal-body">{renderBlocks(s.blocks)}</div>
              </section>
            ))}
          </article>
        </Container>
      </section>
    </MarketingShell>
  );
}
