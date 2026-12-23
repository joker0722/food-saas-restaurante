'use client';

import Link from 'next/link';
import { ArrowUpRight, ChevronRight, Clock, Flame, Pizza, Plus, Search, User, Utensils, X } from 'lucide-react';
import { formatBRL, type PublicMenuDTO, type ProductDTO } from '@food-saas/shared';
import { FoodArt } from './FoodArt';

export function normalizeSearch(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
}

export function MenuFilters({ categories, active, select, search, change, id }: {
  categories: { id:string; name:string }[];
  active:string; select:(id:string)=>void; search:string; change:(query:string)=>void; id:string;
}) {
  function reveal() {
    const bar = document.getElementById(id);
    if (bar && window.scrollY > bar.offsetTop) window.scrollTo({top: bar.offsetTop});
  }
  return <div id={id} className="menu-filters sticky top-0 z-20 bg-zinc-950/95 px-4 pt-2 backdrop-blur-xl">
    <div className="flex items-center gap-2.5 rounded-2xl border border-zinc-800 bg-zinc-900 pl-3.5 focus-within:border-orange-400">
      <Search size={19} aria-hidden className="shrink-0 text-orange-400"/>
      <input type="text" enterKeyHint="search" aria-label="Buscar no cardápio" value={search}
        onChange={e=>{reveal(); change(e.target.value); select('ALL');}}
        placeholder="Buscar no cardápio" className="h-12 min-w-0 flex-1 bg-transparent pr-1 text-white outline-none placeholder:text-zinc-400"/>
      {search && <button className="grid size-11 place-items-center" aria-label="Limpar busca" onClick={()=>{reveal();change('');}}><X size={18}/></button>}
    </div>
    <nav aria-label="Categorias" className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-3">
      {[{id:'ALL',name:'Todos'},...categories].map(c=><button key={c.id} aria-pressed={active===c.id}
        onClick={e=>{reveal();select(c.id);change('');e.currentTarget.scrollIntoView({block:'nearest', inline:'nearest'});}}
        className="min-h-11 shrink-0 rounded-full border border-zinc-800 bg-zinc-900 px-4 text-[13px] font-bold text-zinc-300 aria-pressed:border-orange-400 aria-pressed:bg-orange-400 aria-pressed:text-zinc-950">
        {c.name}
      </button>)}
    </nav>
  </div>;
}

import {useEffect,useState} from 'react';
export function MobileMenu({ menu, customerName, account, open, add, counts, category, select, search, change }: {
  menu:PublicMenuDTO; customerName?:string|null; account:()=>void; open:(product:ProductDTO)=>void;
  add:(product:ProductDTO)=>void; counts:Map<string,number>; category:string; select:(id:string)=>void;
  search:string; change:(query:string)=>void;
}) {
  const {tenant,categories}=menu;
  const key='favorites:'+tenant.slug;
  const [saved,set]=useState<string[]>([]);
  const [only,filter]=useState(false);
  useEffect(()=>{try{set(JSON.parse(localStorage.getItem(key)||'[]'))}catch{}},[key]);
  function toggle(id:string){
    const ids=saved.includes(id)?saved.filter(x=>x!==id):[...saved,id];
    set(ids);if(!ids.length)filter(false);
    try{localStorage.setItem(key,JSON.stringify(ids))}catch{}
  }
  const query=normalizeSearch(search);
  const groups=categories.filter(c=>category==='ALL'||category===c.id).map(c=>({...c,
    products:c.products.filter(p=>(!only||saved.includes(p.id))&&normalizeSearch(p.name+' '+(p.description||'')).includes(query))
  })).filter(c=>c.products.length);
  const items=categories.flatMap(c=>c.products);
  const highlights=items.filter(p=>p.isFeatured && !p.allowHalfAndHalf).slice(0,3);
  const pizza=items.filter(p=>p.allowHalfAndHalf).sort((a,b)=>a.priceCents-b.priceCents)[0];
  if (pizza) highlights.splice(1,0,pizza);
  const available=tenant.customerPermissions?.customer_delivery!==false;
  const table=tenant.customerPermissions?.customer_table_qr!==false;
  return <div className="mobile-menu bg-zinc-950 pb-3 text-zinc-50 sm:hidden">
    <header className="px-4 pb-2 pt-5">
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-orange-400 text-zinc-950"><Flame size={25} strokeWidth={2.6}/></span>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-extrabold leading-tight tracking-tight">{tenant.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs font-medium text-zinc-300">
            <span className={tenant.isOpen?'text-emerald-400':'text-rose-300'}>{tenant.isOpen?'Aberto':'Fechado'}</span>
            <span className="inline-flex items-center gap-1"><Clock size={13}/>{tenant.estimatedMinutesMin}–{tenant.estimatedMinutesMax} min</span>
          </div>
        </div>
        <button onClick={account} className="flex min-h-11 max-w-[36%] shrink-0 items-center gap-1.5 rounded-full border border-zinc-700 px-2.5 text-xs font-bold">
          <User size={16} className="shrink-0 max-[350px]:hidden"/><span className="min-w-0 truncate">{customerName?.split(' ')[0]||'Entrar'}</span>
        </button>
      </div>
      {table && <Link href={'/'+tenant.slug+'/mesa'} className="mt-4 flex min-h-11 items-center gap-2 rounded-xl bg-orange-400/10 px-3 text-[13px] font-bold text-orange-300">
        <Utensils size={16}/> Pedir na mesa <span className="ml-auto text-xs font-medium">Sem login</span><ChevronRight size={16}/>
      </Link>}
      {!available && <p className="mt-3 text-sm text-amber-200">Entrega e retirada indisponíveis.</p>}
    </header>
    <MenuFilters categories={categories} active={category} select={select} search={search} change={change} id="menu-filters"/>
    {!!saved.length&&<button className="ml-4 min-h-11 text-sm font-bold text-rose-300" aria-pressed={only} onClick={()=>{select('ALL');filter(!only)}}>{only?'Ver todos':'♥ Favoritos · '+saved.length}</button>}
    {!only&&!query && category==='ALL' && available && highlights.length>0 &&
      <section aria-label="Destaques" className="no-scrollbar flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4 pb-2">
        {highlights.map((p,i)=><button key={p.id} onClick={()=>open(p)}
          className={'special relative flex min-h-44 shrink-0 snap-start flex-col items-start justify-between overflow-hidden rounded-[24px] p-4 min-[380px]:p-5 text-left text-zinc-950 '+(highlights.length>1?'w-[91%] ':'w-full ')+['bg-[#ffad49]','bg-[#ff886d]','bg-[#a8dec4]','bg-[#ffcf66]'][i%4]}>
          <FoodArt product={p} className="absolute right-[3%] top-1/2 aspect-square w-[40%] max-w-40 -translate-y-1/2 rounded-full shadow-lg ring-2 ring-white/35"/>
          <span className="relative flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.14em]">
            {p.allowHalfAndHalf?<Pizza size={14}/>:<Flame size={14}/>} {p.allowHalfAndHalf?'Meio a meio':'Destaque'}
          </span>
          <span className="relative w-[54%] break-words py-2 text-[clamp(18px,5.35vw,28px)] font-extrabold leading-[1.08] tracking-tight">{p.allowHalfAndHalf?'Monte sua pizza':p.name}</span>
          <span className="relative z-10 inline-flex items-center gap-2 rounded-full bg-zinc-950 px-3 py-2 text-sm font-bold text-white">
            {p.allowHalfAndHalf?'Desde ':''}{formatBRL(p.priceCents)} <ArrowUpRight size={17}/>
          </span>
        </button>)}
      </section>}
    <main className="space-y-6 px-4 pt-4">
      {!groups.length && <div className="py-8 text-center"><p>Nenhum item encontrado.</p><button onClick={()=>{change('');select('ALL');}} className="mt-3 rounded-xl bg-zinc-800 px-5 py-3 text-sm font-bold">Ver cardápio completo</button></div>}
      {groups.map(c=><section key={c.id}>
        <h2 className="mb-1 flex items-center justify-between gap-2 text-xl font-extrabold tracking-tight">{c.name}
          <span className="text-xs font-medium text-zinc-400">{c.products.length} {c.products.length===1?'item':'itens'}</span>
        </h2>
        <div className="divide-y divide-zinc-800">
        {c.products.map(p=>{
          const simple=!p.allowHalfAndHalf && !p.modifierGroups.length;
          const count=counts.get(p.id)||0;
          return <article key={p.id} className="relative flex items-center gap-3 py-4">
            <button aria-label={'Favoritar '+p.name} aria-pressed={saved.includes(p.id)} onClick={()=>toggle(p.id)} className="absolute right-0 top-0 grid size-11 place-items-center text-xl text-rose-300">{saved.includes(p.id)?'♥':'♡'}</button>
            <button disabled={!available} onClick={()=>open(p)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <FoodArt product={p} className="size-[clamp(76px,23vw,110px)] shrink-0 rounded-[18px] bg-zinc-900"/>
              <span className="min-w-0 flex-1 pr-11">
                <strong className="block text-[15px] font-extrabold leading-snug">{p.name}</strong>
                {p.description && <span className="mt-1 line-clamp-2 text-[13px] leading-[1.45] text-zinc-400">{p.description}</span>}
                <span className="mt-2 block text-[15px] font-extrabold text-orange-300">{formatBRL(p.priceCents)}</span>
              </span>
            </button>
            {available && <button aria-label={(simple?'Adicionar ':'Personalizar ')+p.name} onClick={()=>simple?add(p):open(p)}
              className="absolute bottom-1 right-0 grid size-11 place-items-center rounded-full bg-zinc-800 text-orange-300 active:bg-orange-400 active:text-black">
              <Plus size={21} strokeWidth={2.5}/>
              {count>0 && <span className="absolute -right-0.5 -top-1 rounded-full bg-orange-400 px-1.5 text-xs font-black text-black">{count}</span>}
            </button>}
          </article>;
        })}
        </div>
      </section>)}
    </main>
  </div>;
}
