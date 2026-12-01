import DashboardGeral, { dashboardVazio } from '@/components/admin/DashboardGeral';

export default function Page() {
  return <DashboardGeral dados={dashboardVazio()} />;
}
