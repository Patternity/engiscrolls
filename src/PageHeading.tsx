import type { ReactNode } from 'react';
import { useEngineeringGrid } from './useEngineeringGrid';

export function PageHeading({ label, children, description, back, embedded = false }: {
  label: string;
  children: ReactNode;
  description?: ReactNode;
  back?: ReactNode;
  embedded?: boolean;
}) {
  const grid = useEngineeringGrid();
  return <header className={embedded ? "page-heading" : "page-heading engineering-grid"} ref={embedded ? undefined : grid}>
    {back && <div className="page-back">{back}</div>}
    <p className="eyebrow">{label}</p>
    <h1>{children}</h1>
    {description && <div className="page-description">{description}</div>}
  </header>;
}
