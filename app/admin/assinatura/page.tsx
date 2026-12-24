import AssinaturaComAcoes from '@/components/admin/AssinaturaAcoes';
import { PerfilBaixaAsaas } from '@/components/admin/PerfilBaixaAsaas';

export default function Page() {
    return <>
        <AssinaturaComAcoes />
        {/* Com o acesso suspenso o Perfil fica fechado; desligar a conta do Asaas continua possível por aqui (166 C2). */}
        <PerfilBaixaAsaas soDesconectar />
    </>;
}
