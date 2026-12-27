export function MesaFlowLogo({
  size = 38,
  showText = false,
  subtitle = 'by WOW Systems',
}: {
  size?: number;
  showText?: boolean;
  subtitle?: string;
}) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <img
        src="/brand/mesaflow-icon.png"
        alt="MesaFlow"
        width={size}
        height={size}
        className="shrink-0 rounded-xl border border-orange-500/35 object-cover shadow-lg shadow-orange-600/20"
        style={{ width: size, height: size }}
      />
      {showText && (
        <span className="flex flex-col leading-tight">
          <span className="text-base font-black tracking-tight text-white">MesaFlow</span>
          {subtitle && (
            <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-orange-400">
              {subtitle}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
