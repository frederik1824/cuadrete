import HelpTip from './HelpTip';
import type { ReactNode } from 'react';

export default function KpiCard({ title, value, definition, helpText }: {
  title: string;
  value: ReactNode;
  definition: string;
  helpText?: string;
}) {
  const tooltipText = helpText || definition;
  return (
    <article className="card card-pad ai-kpi">
      <div>{title} <HelpTip text={tooltipText} /></div>
      <strong>{value}</strong>
      <p>{definition}</p>
    </article>
  );
}
