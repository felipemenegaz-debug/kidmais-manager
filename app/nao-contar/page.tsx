import type { Metadata } from 'next';
import admin from '@/components/admin/admin.module.css';
import { fonteAdmin } from '@/components/admin/fonte';
import tokens from '@/components/admin/tokens.module.css';
import NaoContar from '@/components/analytics/NaoContar';

export const metadata: Metadata = {
    title: 'Contagem de visitas — iA.Fest',
    robots: { index: false, follow: false },
};

export default function PaginaNaoContar() {
    return (
        <div className={`${fonteAdmin.variable} ${tokens.tema}`} style={{ minHeight: '100svh', paddingInline: 16 }}>
            <main className={`${admin.page} ${admin.login}`}>
                <h1>Contagem de visitas</h1>
                <NaoContar />
            </main>
        </div>
    );
}
