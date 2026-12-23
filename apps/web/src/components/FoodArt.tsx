'use client';

import { menuPhoto } from '../lib/menuPhotos';
import { useState } from 'react';
import { UtensilsCrossed } from 'lucide-react';

// Ilustrações para itens sem foto. A foto cadastrada pela loja sempre tem prioridade.
export function FoodArt({ product, className = '' }: {
  product: { name: string; imageUrl?: string | null; station?: string };
  className?: string;
}) {
  const [failed, setFailed] = useState('');
  const photo = menuPhoto(product.name);
  const fallback = photo ? '/cardapio/' + photo + '.webp' : null;
  const src = product.imageUrl && failed !== product.imageUrl && failed !== fallback
    ? product.imageUrl : fallback;
  if (src && src !== failed) {
    return <img src={src} alt="" onError={() => setFailed(src)}
      className={className + ' object-cover'} loading="lazy" />;
  }
  const name = product.name.toLowerCase();
  const salad = /salada|classic/.test(name);
  const bacon = name.includes('bacon');
  const shake = name.includes('shake');
  const kind = /pizza/.test(name) ? 'pizza' : /batata|fritas/.test(name) ? 'fries'
    : /smash|burger|hambúrguer|bacon monster/.test(name) ? 'burger'
    : /refrigerante|shake|suco/.test(name) ? 'drink' : 'other';
  if (kind === 'other') return <span className={className + ' grid place-items-center bg-white/10 text-orange-400'}><UtensilsCrossed aria-hidden/></span>;

  const patty = (y:number) => <g transform={'translate(0 '+y+')'}>
    <path fill="#7a3824" d="M16 0Q10 5 16 12Q21 16 30 14Q44 18 53 14Q78 16 85 13Q99 16 106 11Q112 4 104-1Z"/>
    <path stroke="none" fill="#492218" d="M16 5q12 5 21 2t21 1t25 0t23-3q4 8-17 7L30 13Q13 14 16 5"/>
    <path fill="#ffbf24" d="M14 0L24-6H97L110 0L90 4L79 12Q76 14 72 10L63 5L32 3L24 6Z"/>
    <path stroke="none" fill="#ffe472" d="M22-1h78L80 4Z"/>
  </g>;
  return <svg viewBox="0 0 120 120" aria-hidden className={className} fill="none" stroke="#381a12" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round">
    <ellipse cx="61" cy="106" rx="44" ry="6" fill="#160e09" opacity=".2" stroke="none"/>
    {kind === 'burger' && <g transform="rotate(-7 60 60)">
      <path fill="#e57b26" d="M17 80Q56 73 104 80Q108 101 88 102Q50 106 29 101Q14 99 17 80Z"/>
      <path fill="#ffc566" stroke="none" d="M19 83L102 81Q99 96 72 95L34 94Q18 94 19 83"/>
      {patty(72)}
      {salad ? <path fill="#ed4832" d="M17 59Q57 52 102 58Q111 67 101 71L22 70Q12 68 17 59Z"/> : patty(56)}
      {bacon && <path fill="#dc4232" d="M9 54l25-8 30 7 24-6 24 5-6 9-20-5-23 7-28-7-21 7Z"/>}
      <path fill="#8fca43" d="M16 42Q10 44 8 52Q12 59 24 52Q34 49 42 57Q48 62 58 54Q64 50 72 55Q84 62 90 54Q96 49 103 54Q120 56 104 40Z"/>
      <path fill="#ec872a" d="M13 42C14 1 102-3 107 41Q108 49 91 48L25 48Q11 48 13 42Z"/>
      <path fill="#ffb347" stroke="none" d="M16 38C25 5 89 5 100 35Q80 42 16 38"/>
      <path stroke="#ffe2a1" strokeWidth="3.4" d="M25 31Q33 21 47 20M36 35l3-2M50 28l2 2M61 21l3 1M72 30l3-2M86 34l2 1M57 38l3-1"/>
    </g>}
    {kind === 'fries' && <g transform="rotate(7 60 60)">
      {[-23,-9,6,19,-14,3,22].map((angle,i)=><g key={i} transform={'rotate('+angle+' '+(30+i*10)+' 70)'}>
        <rect x={24+i*10} y={11+i*11%25} width="12" height="65" rx="2" fill="#ffb626"/>
        <path stroke="#ffe597" strokeWidth="4" d={'M'+(28+i*10)+' '+(15+i*11%25)+'v37'}/>
      </g>)}
      <path fill={bacon?'#8c362b':'#fa5332'} d="M16 49Q57 73 105 49L95 101Q59 111 27 101Z"/>
      <path fill="#ffcb4f" d="M60 67l5 9 11 2-8 8 1 10-9-5-10 5 2-11-8-7 11-2Z"/>
    </g>}
    {kind === 'drink' && <g transform="rotate(9 60 60)">
      <path strokeWidth="9" d="M60 42L66 13H85"/><path stroke="#f56c44" strokeWidth="4" d="M60 42L66 13H85"/>
      <path fill={shake?'#b76640':'#48b8b3'} d="M29 39H92L84 101Q61 109 37 101Z"/>
      <path fill="#fff2cf" d="M30 35Q28 17 46 20Q52 3 62 17Q79 10 81 26Q95 25 91 36Z"/>
      <rect x="24" y="34" width="72" height="10" rx="4" fill="#ffdf9c"/>
      <path fill="#fff2cf" d="M63 51L45 76H58L55 95L76 67H63Z"/>
    </g>}
    {kind === 'pizza' && <g transform="rotate(-14 60 60)">
      <path fill="#ffba28" d="M12 35Q49 5 106 35L68 103Q63 113 57 105L43 81V92Q39 100 35 92V74Z"/>
      <path fill="#ef8626" d="M8 32Q57-3 110 31Q114 44 101 46Q61 21 18 46Q6 46 8 32Z"/>
      <path stroke="#ffd281" strokeWidth="4" d="M17 35Q56 8 101 34"/>
      {[[43,53],[78,48],[61,79]].map(([x,y])=><circle key={x} cx={x} cy={y} r="10" fill="#ee472f"/>)}
      <path fill="#77b740" d="M52 37q14-3 11 12q-14 0-11-12M70 65q6-9 15-5q-3 11-15 5Z"/>
    </g>}
  </svg>;
}
