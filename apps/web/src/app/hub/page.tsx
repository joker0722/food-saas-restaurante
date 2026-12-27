'use client';
import {DevicePanel} from '@/components/DevicePanel';
import {MesaFlowLogo} from '@/components/MesaFlowLogo';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ChefHat, Bike, Utensils, LayoutDashboard, ArrowUpRight } from 'lucide-react';
import { USER_ROLE_LABELS } from '@food-saas/shared';
import { apiFetch, logoutSession } from '@/lib/api';
import { can, hasPanel, type Staff } from '@/lib/access';

export default function Hub() {
  const [user,setUser] = useState<Staff>();
  useEffect(() => {
    apiFetch<{ user: Staff }>('/api/v1/auth/me', { auth: true })
      .then(res => setUser(res.user)).catch(() => window.location.replace('/login'));
  }, []);
  if (!user) return null;
  const areas = [
    { href:'/admin', label:'Painel da loja', icon:LayoutDashboard, visible:hasPanel(user) },
    { href:'/garcom', label:'Atendimento no salão', icon:Utensils, visible:can(user,'manage_tables_waiter') },
    { href:'/cozinha', label:'Fila da cozinha', icon:ChefHat, visible:can(user,'view_kds') },
    { href:'/motoboy', label:'Rotas e entregas', icon:Bike, visible:can(user,'access_courier_app') },
  ].filter(a => a.visible);
  return <main className="mx-auto max-w-lg space-y-4 px-5 py-12">
    <div className="mb-2"><MesaFlowLogo size={38} showText subtitle="by WOW Systems" /></div>
    <p className="text-xs font-bold uppercase tracking-widest text-orange-400">{user.tenantName} · {USER_ROLE_LABELS[user.role]}</p>
    <h1 className="pb-4 text-3xl font-black">Olá, {user.name.split(' ')[0]}</h1>
    {areas.map(({href,label,icon:Icon}) => <Link key={href} href={href} className="flex items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-900 p-5 font-bold hover:border-orange-400"><Icon className="text-orange-400"/>{label}<ArrowUpRight className="ml-auto text-zinc-500"/></Link>)}
    {!areas.length && <p>Seu perfil ainda não tem áreas liberadas. Fale com o responsável pela loja.</p>}
    <DevicePanel user={user}/>
    <button className="py-3 text-sm text-zinc-400" onClick={async () => { await logoutSession(); window.location.replace('/' + user.tenantSlug); }}>Sair da conta</button>
  </main>;
}
