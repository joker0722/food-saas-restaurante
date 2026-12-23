'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DigitalMenuClient } from '@/components/DigitalMenuClient';
import { apiFetch, clearStoredAuth } from '@/lib/api';
import { staffHome, type Staff } from '@/lib/access';

export default function HomePage() {
  const [slug, setSlug] = useState('');
  const router = useRouter();
  useEffect(() => {
    const openMenu = () => setSlug(localStorage.getItem('fs_last_store') || process.env.NEXT_PUBLIC_DEFAULT_TENANT_SLUG || 'smash-house');

    apiFetch<{user: Staff}>('/api/v1/auth/me', {auth:true})
      .then(({user}) => router.replace(staffHome(user)))
      .catch(() => { clearStoredAuth(); openMenu(); });
  }, [router]);
  return slug ? <DigitalMenuClient slug={slug} /> : <main className="p-8 text-center text-orange-300">Abrindo sua loja…</main>;
}
