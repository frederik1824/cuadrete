import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const SERIES = [
  { key: 'registrations', name: 'Registros', color: 'var(--ai-series-registration)', dash: undefined },
  { key: 'activations', name: 'Activaciones', color: 'var(--ai-series-activation)', dash: '8 4' },
  { key: 'active', name: 'Empresas activas', color: 'var(--ai-series-active)', dash: '2 4' },
];

function formatPeriod(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  if (value.length === 7) {
    return new Intl.DateTimeFormat('es-DO', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(date);
  }
  return new Intl.DateTimeFormat('es-DO', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(date).replace('.', '');
}

function ActivityChart({ rows }: { rows: Record<string, unknown>[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={rows} margin={{ top: 12, right: 20, left: 8, bottom: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--cq-border)" />
        <XAxis dataKey="period" tickFormatter={formatPeriod} interval="preserveStartEnd" minTickGap={24} />
        <YAxis label={{ value: 'Empresas', angle: -90, position: 'insideLeft' }} allowDecimals={false} />
        <Tooltip labelFormatter={(value) => formatPeriod(String(value))} />
        <Legend />
        {SERIES.map((series) => <Line
          key={series.key}
          type="monotone"
          dataKey={series.key}
          name={series.name}
          stroke={series.color}
          strokeWidth={2.5}
          strokeDasharray={series.dash}
          dot={false}
          activeDot={{ r: 4 }}
        />)}
      </LineChart>
    </ResponsiveContainer>
  );
}

function OperationsChart({ rows }: { rows: Record<string, unknown>[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={rows} margin={{ top: 12, right: 20, left: 8, bottom: 8 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--cq-border)" />
        <XAxis dataKey="period" tickFormatter={formatPeriod} interval="preserveStartEnd" minTickGap={24} />
        <YAxis label={{ value: 'Operaciones', angle: -90, position: 'insideLeft' }} allowDecimals={false} />
        <Tooltip labelFormatter={(value) => formatPeriod(String(value))} />
        <Area
          type="monotone"
          dataKey="operations"
          name="Operaciones significativas"
          stroke="var(--ai-series-operations)"
          fill="var(--ai-series-operations)"
          fillOpacity={0.16}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function ModuleChart({ rows }: { rows: Record<string, unknown>[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={rows} margin={{ top: 12, right: 20, left: 8, bottom: 24 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="var(--cq-border)" />
        <XAxis dataKey="module" interval={0} angle={-20} textAnchor="end" />
        <YAxis label={{ value: 'Porcentaje de empresas activas', angle: -90, position: 'insideLeft' }} domain={[0, 100]} />
        <Tooltip formatter={(value) => [`${value}%`, 'Empresas activas']} />
        <Bar dataKey="rate" name="Empresas activas" fill="var(--cq-turquoise-700)" />
      </BarChart>
    </ResponsiveContainer>
  );
}

export default function RechartsView({ rows, kind }: {
  rows: Record<string, unknown>[];
  kind: 'companies' | 'operations' | 'module';
}) {
  if (kind === 'companies') return <ActivityChart rows={rows} />;
  if (kind === 'operations') return <OperationsChart rows={rows} />;
  return <ModuleChart rows={rows} />;
}
