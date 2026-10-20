export const taskKindLabels: Record<string, string> = {
  contact: 'Contactar', follow_up: 'Dar seguimiento', review: 'Revisar cuenta', other: 'Otra',
};
export const taskStatusLabels: Record<string, string> = {
  open: 'Abiertas', done: 'Hechas', dismissed: 'Descartadas',
};
export const templateLabels: Record<string, string> = {
  follow_up: 'Seguimiento amable', at_risk: 'Empresa en riesgo', reactivation: 'Reactivación',
};

export type RetentionTask = {
  id: number; company_id: number; company_name?: string; kind: string; status: string;
  due_at: string | null; note: string | null; created_at: string;
};
export type ContactSummary = {
  opt_out: boolean; opted_out_at: string | null; contacts_90d: number; max_contacts_90d: number;
  can_contact: boolean; contacts: { template_key: string; sent_at: string; channel: string }[];
  tasks: RetentionTask[];
};
export type MessagePreview = {
  subject: string; paragraphs: string[]; recipient: { name: string; email: string } | null;
  template_active: boolean; blocked_reason: string | null;
};
export type RetentionTemplate = { key: string; subject: string; body: string; active: number };

export function formatDay(value: string | null) {
  if (!value) return 'Sin fecha';
  return new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('es-DO');
}
