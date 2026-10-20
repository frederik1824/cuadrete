export default function AnalyticsEmpty({
  enough_companies: enoughCompanies,
  enough_history_days: enoughHistory,
  historyDays,
}: {
  enough_companies: boolean;
  enough_history_days: boolean;
  historyDays: number;
}) {
  if (enoughCompanies && enoughHistory) return null;
  const historyUnit = historyDays === 1 ? 'día' : 'días';
  const message = enoughCompanies
    ? `El histórico instrumentado abarca ${historyDays} ${historyUnit}; las conversiones y retención se vuelven fiables con ≥ 30 días.`
    : 'Aún no hay suficientes empresas para interpretar estos números.';
  return <div className="alert" role="status">{message}</div>;
}
