import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { money } from '../lib/format';

export default function SimpleSalesChart({ data }: { data: { date: string; total: number }[] }) {
  const chartData = data.slice(-7).map((item) => ({
    ...item,
    label: new Intl.DateTimeFormat('es-DO', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${item.date}T12:00:00Z`)),
  }));
  const sum = chartData.reduce((total, item) => total + item.total, 0);
  return <div className="sd-chart" role="img" aria-label={`Ventas de los últimos 7 días: ${money(sum)} en total`}>
    <p className="sd-chart-summary">En los últimos 7 días: <b>{money(sum)}</b></p>
    <ResponsiveContainer width="100%" height={220}>
      <BarChart data={chartData} margin={{ top: 10, right: 8, left: 4, bottom: 0 }}>
        <CartesianGrid stroke="var(--border)" vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} />
        <YAxis tickFormatter={(value) => `${Math.round(value / 1000)}k`} tickLine={false} axisLine={false} width={38} />
        <Tooltip formatter={(value: number) => [money(value), 'Ventas']} />
        <Bar dataKey="total" name="Ventas" fill="var(--chart-primary)" radius={[5, 5, 0, 0]} maxBarSize={44} />
      </BarChart>
    </ResponsiveContainer>
  </div>;
}
