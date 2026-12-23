'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, useEffect } from 'react';
import { LayoutDashboard, CookingPot, Bike, Grid2X2, ConciergeBell } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { Staff, can, hasPanel } from '@/lib/access';

export function MobileDock() {
  const path = usePathname();
  useEffect(() => {
    localStorage.removeItem('food_saas_token');
    localStorage.removeItem('food_saas_user');
  }, []);
  const [user, set] = useState<Staff | null>(null);
  const active = ['/admin', '/garcom', '/motoboy', '/cozinha', '/hub'].includes(path);
  useEffect(() => {
    if (!active) return;
    let live = true;
    const refresh = () =>
      apiFetch<{ user: Staff }>('/api/v1/auth/me')
        .then((r) => live && set(r.user))
        .catch(() => live && set(null));
    refresh();
    window.addEventListener('staff-change', refresh);
    return () => {
      live = false;
      window.removeEventListener('staff-change', refresh);
    };
  }, [active, path]);
  if (!active || !user) return null;
  const links = [
    { href: '/admin', label: 'Painel', Icon: LayoutDashboard, ok: hasPanel(user) },
    { href: '/garcom', label: 'Mesas', Icon: ConciergeBell, ok: can(user, 'manage_tables_waiter') },
    { href: '/cozinha', label: 'Cozinha', Icon: CookingPot, ok: can(user, 'view_kds') },
    { href: '/motoboy', label: 'Entregas', Icon: Bike, ok: can(user, 'access_courier_app') },
    { href: '/hub', label: 'Mais', Icon: Grid2X2, ok: true },
  ].filter((x) => x.ok);
  if (links.length < 3)
    return path === '/hub' ? null : (
      <Link
        href="/hub"
        className="fixed bottom-5 right-4 z-30 rounded-full bg-zinc-800 px-4 py-3 text-sm text-white shadow-xl sm:hidden"
      >
        Mais
      </Link>
    );
  return (
    <nav
      aria-label="Áreas de trabalho"
      className="staff-dock fixed inset-x-0 bottom-0 z-40 flex border-t border-white/10 bg-zinc-950/95 px-1 pt-1 shadow-2xl backdrop-blur-xl sm:hidden"
    >
      {links.map(({ href, label, Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={path === href ? 'page' : undefined}
          className={
            'flex h-14 flex-1 flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-bold ' +
            (path === href ? 'bg-orange-500/15 text-orange-400' : 'text-zinc-300')
          }
        >
          <Icon size={21} />
          {label}
        </Link>
      ))}
    </nav>
  );
}
