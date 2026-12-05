import React from 'react';
import { ExternalLink, Mail } from 'lucide-react';
import { buildApplyMailto, trackPublicJobApplyClick, type PublicHiring } from '../lib/public-hiring';

/**
 * Apply actions for jobs shared by the Blumebyte team. Applicants contact the
 * employer directly (email or the employer's own page); we only count clicks.
 */
export function ExternalApplyButtons({ job, size = 'sm', className = '', single = false }: { job: PublicHiring; size?: 'sm' | 'lg'; className?: string; single?: boolean }) {
  const mailto = buildApplyMailto(job);
  const showLink = !!job.applyUrl && !(single && mailto);
  const btn = size === 'sm' ? 'bb-btn-sm flex-1' : '';
  const track = () => trackPublicJobApplyClick(job.id);
  return (
    <div className={`flex flex-wrap gap-2 ${className}`}>
      {mailto && (
        <a href={mailto} onClick={track} className={`bb-btn bb-btn-primary ${btn}`}>
          <Mail className="h-4 w-4" aria-hidden="true" />
          {single ? 'Apply' : 'Apply by email'}
        </a>
      )}
      {showLink && (
        <a
          href={job.applyUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          onClick={track}
          className={`bb-btn ${mailto ? 'bb-btn-secondary' : 'bb-btn-primary'} ${btn}`}
        >
          <ExternalLink className="h-4 w-4" aria-hidden="true" />
          {mailto ? 'Employer site' : single ? 'Apply' : 'Apply on employer site'}
        </a>
      )}
    </div>
  );
}

export function SharedJobNote({ job }: { job: PublicHiring }) {
  return (
    <p className="text-xs bb-muted">
      Shared by Blumebyte
      {job.sourceName && (
        <>
          {' · source: '}
          {job.sourceUrl ? (
            <a href={job.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="underline" onClick={(e) => e.stopPropagation()}>
              {job.sourceName}
            </a>
          ) : (
            job.sourceName
          )}
        </>
      )}
      . Apply directly to the employer. Never pay anyone to apply for a job.
    </p>
  );
}
