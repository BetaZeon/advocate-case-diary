'use client';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DashboardData } from '@cms/shared';

export function CompanyChart({ data }: { data: DashboardData['company_distribution'] }) {
  const rows = data.filter((d) => d.total > 0).slice(0, 15).map((d) => ({ name: d.company_name, Active: d.active, Total: d.total }));
  const height = Math.max(220, rows.length * 38 + 60);
  return (
    <div style={{ height }} role="img" aria-label="Cases per company (active and total)">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }} barGap={2}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
          <YAxis type="category" dataKey="name" width={150} tick={{ fontSize: 12, fill: '#334155' }} />
          <Tooltip cursor={{ fill: '#f1f5f9' }} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Bar dataKey="Active" fill="#1e3a8a" radius={[0, 3, 3, 0]} />
          <Bar dataKey="Total" fill="#94a3b8" radius={[0, 3, 3, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
