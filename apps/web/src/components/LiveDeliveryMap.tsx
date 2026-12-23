'use client';

import { useMemo } from 'react';
import { Bike, MapPin, Navigation } from 'lucide-react';

interface LatLng {
  lat: number;
  lng: number;
}

const TILE_SIZE = 256;

function projectWebMercator(lat: number, lng: number, zoom: number): { x: number; y: number } {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const x = ((lng + 180) / 360) * scale;
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.min(Math.max(sinLat, -0.9999), 0.9999);
  const y = (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function chooseZoom(points: LatLng[], width: number, height: number): number {
  if (points.length <= 1) return 15;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);

  for (let z = 16; z >= 10; z--) {
    const nw = projectWebMercator(maxLat, minLng, z);
    const se = projectWebMercator(minLat, maxLng, z);
    const spanX = Math.abs(se.x - nw.x);
    const spanY = Math.abs(se.y - nw.y);
    if (spanX <= width * 0.68 && spanY <= height * 0.64) {
      return z;
    }
  }
  return 11;
}

/**
 * Mapa interativo leve com tiles OpenStreetMap + polilinha da rota de ruas reais
 * mostrando simultaneamente a localização ao vivo do Motoboy e o endereço de destino!
 */
export function LiveDeliveryMap({
  courier,
  customer,
  routePoints,
}: {
  courier: LatLng;
  customer?: LatLng | null;
  routePoints: Array<[number, number]>;
}) {
  const width = 640;
  const height = 320;

  const mapData = useMemo(() => {
    const allPoints: LatLng[] = [
      courier,
      ...(customer ? [customer] : []),
      ...routePoints.map(([lat, lng]) => ({ lat, lng })),
    ];
    const zoom = chooseZoom(allPoints, width, height);

    const lats = allPoints.map((p) => p.lat);
    const lngs = allPoints.map((p) => p.lng);
    const centerLat = (Math.min(...lats) + Math.max(...lats)) / 2;
    const centerLng = (Math.min(...lngs) + Math.max(...lngs)) / 2;

    const centerPx = projectWebMercator(centerLat, centerLng, zoom);
    const originX = centerPx.x - width / 2;
    const originY = centerPx.y - height / 2;

    const minTileX = Math.floor(originX / TILE_SIZE);
    const maxTileX = Math.floor((originX + width) / TILE_SIZE);
    const minTileY = Math.floor(originY / TILE_SIZE);
    const maxTileY = Math.floor((originY + height) / TILE_SIZE);
    const maxTiles = Math.pow(2, zoom);

    const tiles: Array<{ key: string; url: string; left: number; top: number }> = [];
    for (let tx = minTileX; tx <= maxTileX; tx++) {
      for (let ty = minTileY; ty <= maxTileY; ty++) {
        if (ty < 0 || ty >= maxTiles) continue;
        const wrappedX = ((tx % maxTiles) + maxTiles) % maxTiles;
        tiles.push({
          key: `${zoom}-${wrappedX}-${ty}`,
          url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
          left: tx * TILE_SIZE - originX,
          top: ty * TILE_SIZE - originY,
        });
      }
    }

    const toScreen = (lat: number, lng: number) => {
      const p = projectWebMercator(lat, lng, zoom);
      return {
        x: ((p.x - originX) / width) * 100,
        y: ((p.y - originY) / height) * 100,
        px: p.x - originX,
        py: p.y - originY,
      };
    };

    const courierPos = toScreen(courier.lat, courier.lng);
    const customerPos = customer ? toScreen(customer.lat, customer.lng) : null;

    const polylineCoords =
      routePoints.length >= 2
        ? routePoints.map(([lat, lng]) => {
            const p = toScreen(lat, lng);
            return `${p.px.toFixed(1)},${p.py.toFixed(1)}`;
          })
        : customerPos
          ? [
              `${courierPos.px.toFixed(1)},${courierPos.py.toFixed(1)}`,
              `${customerPos.px.toFixed(1)},${customerPos.py.toFixed(1)}`,
            ]
          : [];

    return { tiles, courierPos, customerPos, polylineStr: polylineCoords.join(' ') };
  }, [courier, customer, routePoints]);

  return (
    <div className="space-y-2">
      <div className="relative h-64 w-full overflow-hidden bg-zinc-950 sm:h-72">
        {/* Camada de tiles do mapa (OpenStreetMap) */}
        <div
          className="absolute inset-0 select-none"
          style={{ filter: 'brightness(0.82) contrast(1.06) saturate(0.95)' }}
        >
          {mapData.tiles.map((t) => (
            <img
              key={t.key}
              src={t.url}
              alt=""
              draggable={false}
              className="pointer-events-none absolute h-[256px] w-[256px] max-w-none"
              style={{
                left: `${(t.left / width) * 100}%`,
                top: `${(t.top / height) * 100}%`,
                width: `${(TILE_SIZE / width) * 100}%`,
                height: `${(TILE_SIZE / height) * 100}%`,
              }}
            />
          ))}
        </div>

        {/* Camada SVG com a rota real das ruas */}
        {mapData.polylineStr && (
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="pointer-events-none absolute inset-0 h-full w-full"
          >
            {/* Sombra da rota */}
            <polyline
              points={mapData.polylineStr}
              fill="none"
              stroke="rgba(0,0,0,0.65)"
              strokeWidth="8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Linha principal da rota */}
            <polyline
              points={mapData.polylineStr}
              fill="none"
              stroke="#f97316"
              strokeWidth="4.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="10 6"
            />
          </svg>
        )}

        {/* Pino de Destino (Endereço do Cliente) */}
        {mapData.customerPos && (
          <div
            className="pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full"
            style={{ left: `${mapData.customerPos.x}%`, top: `${mapData.customerPos.y}%` }}
          >
            <div className="flex flex-col items-center">
              <span className="mb-1 whitespace-nowrap rounded-full bg-zinc-950/90 px-2 py-0.5 text-[10px] font-black text-emerald-300 shadow">
                Seu destino
              </span>
              <div className="flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-emerald-600 text-white shadow-lg">
                <MapPin className="h-4 w-4" />
              </div>
            </div>
          </div>
        )}

        {/* Marcador Animado do Motoboy ao Vivo */}
        <div
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2 transition-all duration-700"
          style={{ left: `${mapData.courierPos.x}%`, top: `${mapData.courierPos.y}%` }}
        >
          <div className="relative flex flex-col items-center">
            <span className="mb-1 whitespace-nowrap rounded-full bg-sky-600 px-2 py-0.5 text-[10px] font-black text-white shadow-lg">
              Motoboy
            </span>
            <span className="absolute top-6 h-9 w-9 animate-ping rounded-full bg-sky-400/50" />
            <div className="relative flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-sky-600 text-white shadow-xl">
              <Bike className="h-4 w-4" />
            </div>
          </div>
        </div>

        {/* Crédito obrigatório OpenStreetMap */}
        <span className="pointer-events-none absolute bottom-1 right-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[9px] text-zinc-300">
          © OpenStreetMap
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 pb-3 text-[11px] text-zinc-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full bg-sky-500" /> Motoboy ao vivo
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Navigation className="h-3 w-3 text-orange-400" /> Rota até você
        </span>
        {customer && (
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Destino
          </span>
        )}
      </div>
    </div>
  );
}
