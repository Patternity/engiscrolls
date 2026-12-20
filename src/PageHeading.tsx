import type { ReactNode } from 'react';

export function PageHeading({ label, children, description, back }: {
  label: string;
  children: ReactNode;
  description?: ReactNode;
  back?: ReactNode;
}) {
  return <header className="page-heading">
    {back && <div className="page-back">{back}</div>}
    <p className="eyebrow">{label}</p>
    <h1>{children}</h1>
    {description && <div className="page-description">{description}</div>}
  </header>;
}
