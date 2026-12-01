import { notFound } from 'next/navigation';
import AdminShell from '@/components/admin/AdminShell';
import DashboardGeral, { dashboardAprovado } from '@/components/admin/DashboardGeral';
import { fonteAdmin } from '@/components/admin/fonte';

export default function Page() {
  if (process.env.KIDMAIS_PREVIEW_UX !== '1') notFound();
  return <div className={fonteAdmin.variable}>
    <AdminShell vitrine={{ nome: 'Administrador', caminho: '/admin/dashboard' }}>
      <DashboardGeral dados={dashboardAprovado} />
    </AdminShell>
  </div>;
}
