"use client";
export const dynamic = "force-dynamic";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase, fetchAllRows } from "@/lib/supabase";
import { useAuth } from "@/app/components/AuthProvider";
import { useLang } from "@/app/components/LangProvider";
import { SkeletonPage } from "@/app/components/Skeleton";

// Resumen del año: TODOS los mercados (Marcello y Nuria) juntos, sin filtrar por
// perfil. Solo lo ve Marcello. Junta tres fuentes:
//  - balances: dinero de cada día de mercado (ventas, gastos, neto)
//  - ingresos_historicos: dinero de abril/mayo, antes de los balances (sin gastos)
//  - ventas + sesiones: pósters vendidos (A4 / A3)

interface Mercado { id: string; nombre: string; perfil: string | null }
interface BalRow { fecha: string; mercado_nombre: string; total_ventas: number; total_gastos: number; neto: number }
interface HistRow { fecha: string; evento: string; total: number }
interface SesRow { id: string; fecha: string; mercado_id: string }
interface SerieRef { nombre: string; color: string }
interface VentaRow { sesion_id: string; talla: string; cantidad: number; posters: { nombre: string; series: SerieRef | null } | null }
interface PosterRow { nombre: string; activo: boolean; series: SerieRef | null }

interface Fila {
  ventas: number;
  gastos: number;
  neto: number;
  a4: number;
  a3: number;
  dias: Set<string>;
}

const nuevaFila = (): Fila => ({ ventas: 0, gastos: 0, neto: 0, a4: 0, a3: 0, dias: new Set() });

// Los ingresos históricos guardan el mercado como texto libre
function mercadoDeEvento(evento: string): string {
  const e = evento.toLowerCase();
  if (e.includes("raw")) return "RAW";
  if (e.includes("mauer")) return "Mauerpark";
  if (e.startsWith("box")) return "Boxhagener Platz";
  if (e.startsWith("hack")) return "Hackescher Markt";
  if (e.includes("kollwitz")) return "Kollwitzplatz";
  return evento.trim();
}

function eur(n: number): string {
  return Math.round(n).toLocaleString("es-ES") + " €";
}

function fechaCorta(f: string, meses: string[]): string {
  const [, m, d] = f.split("-");
  return `${parseInt(d)} ${meses[parseInt(m) - 1].slice(0, 3).toLowerCase()}`;
}

export default function ResumenAnualPage() {
  const router = useRouter();
  const { user } = useAuth();
  const { t } = useLang();
  const [loading, setLoading] = useState(true);
  const [mercados, setMercados] = useState<Mercado[]>([]);
  const [balances, setBalances] = useState<BalRow[]>([]);
  const [historicos, setHistoricos] = useState<HistRow[]>([]);
  const [sesiones, setSesiones] = useState<SesRow[]>([]);
  const [ventas, setVentas] = useState<VentaRow[]>([]);
  const [catalogo, setCatalogo] = useState<PosterRow[]>([]);
  const [verTodos, setVerTodos] = useState(false);
  const [anio, setAnio] = useState<string>(String(new Date().getFullYear()));

  useEffect(() => {
    if (!user) return;
    if (user.perfil !== "marcello") { router.replace("/"); return; }
    (async () => {
      const [mRes, bal, hist, ses, ven, pRes] = await Promise.all([
        supabase.from("mercados").select("id, nombre, perfil"),
        fetchAllRows<BalRow>(() => supabase.from("balances").select("fecha, mercado_nombre, total_ventas, total_gastos, neto")),
        fetchAllRows<HistRow>(() => supabase.from("ingresos_historicos").select("fecha, evento, total")),
        fetchAllRows<SesRow>(() => supabase.from("sesiones").select("id, fecha, mercado_id")),
        fetchAllRows<VentaRow>(() => supabase.from("ventas").select("sesion_id, talla, cantidad, posters(nombre, series(nombre, color))")),
        supabase.from("posters").select("nombre, activo, series(nombre, color)"),
      ]);
      setMercados((mRes.data as Mercado[]) || []);
      setBalances(bal);
      setHistoricos(hist);
      setSesiones(ses);
      setVentas(ven);
      setCatalogo((pRes.data as unknown as PosterRow[]) || []);
      setLoading(false);
    })();
  }, [user, router]);

  if (loading || user?.perfil !== "marcello") return <SkeletonPage />;

  // Años con datos (por si el año que viene hay más de uno)
  const anios = [...new Set([
    ...balances.map((b) => b.fecha.slice(0, 4)),
    ...historicos.map((h) => h.fecha.slice(0, 4)),
    ...sesiones.map((s) => s.fecha.slice(0, 4)),
  ])].sort((a, b) => b.localeCompare(a));

  const delAnio = (f: string) => f.startsWith(anio);
  const nombreMercado = new Map(mercados.map((m) => [m.id, m.nombre]));
  const perfilDe = (nombre: string) => mercados.find((m) => m.nombre === nombre)?.perfil || null;

  const total = nuevaFila();
  const porMercado = new Map<string, Fila>();
  const porMes = new Map<string, Fila>();
  const fila = (map: Map<string, Fila>, k: string) => {
    if (!map.has(k)) map.set(k, nuevaFila());
    return map.get(k)!;
  };

  // Días con dinero registrado (para avisar de los días de mercado sin balance)
  const diasConDinero = new Set<string>();

  for (const b of balances) {
    if (!delAnio(b.fecha)) continue;
    const v = Number(b.total_ventas), g = Number(b.total_gastos), n = Number(b.neto);
    const dia = `${b.mercado_nombre}|${b.fecha}`;
    for (const f of [total, fila(porMercado, b.mercado_nombre), fila(porMes, b.fecha.slice(0, 7))]) {
      f.ventas += v; f.gastos += g; f.neto += n; f.dias.add(dia);
    }
    diasConDinero.add(dia);
  }
  for (const h of historicos) {
    if (!delAnio(h.fecha)) continue;
    const nombre = mercadoDeEvento(h.evento);
    const v = Number(h.total);
    const dia = `${nombre}|${h.fecha}`;
    for (const f of [total, fila(porMercado, nombre), fila(porMes, h.fecha.slice(0, 7))]) {
      f.ventas += v; f.neto += v; f.dias.add(dia);
    }
    diasConDinero.add(dia);
  }

  const sesionPorId = new Map(sesiones.filter((s) => delAnio(s.fecha)).map((s) => [s.id, s]));
  const porPoster = new Map<string, { a4: number; a3: number; serie: string; color: string }>();
  const porSerie = new Map<string, { total: number; color: string }>();
  // Pósters vendidos de cada diseño en cada mercado (para el más vendido de cada mercado)
  const posterMercado = new Map<string, Map<string, number>>();
  const diasSinDinero = new Set<string>();
  for (const s of sesionPorId.values()) {
    const nombre = nombreMercado.get(s.mercado_id) || "—";
    const dia = `${nombre}|${s.fecha}`;
    for (const f of [total, fila(porMercado, nombre), fila(porMes, s.fecha.slice(0, 7))]) f.dias.add(dia);
    if (!diasConDinero.has(dia)) diasSinDinero.add(dia);
  }
  for (const v of ventas) {
    const s = sesionPorId.get(v.sesion_id);
    if (!s) continue;
    const nombre = nombreMercado.get(s.mercado_id) || "—";
    const q = Number(v.cantidad) || 0;
    const talla = v.talla === "A3" ? "a3" : "a4";
    for (const f of [total, fila(porMercado, nombre), fila(porMes, s.fecha.slice(0, 7))]) f[talla] += q;
    const p = v.posters?.nombre || "—";
    const serie = v.posters?.series?.nombre || "—";
    const color = v.posters?.series?.color || "#6B7280";
    if (!porPoster.has(p)) porPoster.set(p, { a4: 0, a3: 0, serie, color });
    porPoster.get(p)![talla] += q;
    if (!porSerie.has(serie)) porSerie.set(serie, { total: 0, color });
    porSerie.get(serie)!.total += q;
    if (!posterMercado.has(nombre)) posterMercado.set(nombre, new Map());
    const pm = posterMercado.get(nombre)!;
    pm.set(p, (pm.get(p) || 0) + q);
  }

  const mercadosOrd = [...porMercado.entries()].sort((a, b) => b[1].ventas - a[1].ventas);
  const mesesOrd = [...porMes.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const maxMes = Math.max(1, ...mesesOrd.map(([, f]) => f.ventas));
  // Ranking de diseños: de más a menos vendido
  const ranking = [...porPoster.entries()]
    .map(([nombre, p]) => ({ nombre, ...p, total: p.a4 + p.a3 }))
    .sort((a, b) => b.total - a.total || a.nombre.localeCompare(b.nombre));
  const rankingVisible = verTodos ? ranking : ranking.slice(0, 10);
  // Los que menos se movieron (con alguna venta), de menos a más
  const menosVendidos = [...ranking].reverse().slice(0, 10);
  // Diseños activos sin ninguna venta en el año
  const sinVentas = catalogo
    .filter((p) => p.activo && !porPoster.has(p.nombre))
    .sort((a, b) => a.nombre.localeCompare(b.nombre));
  const series = [...porSerie.entries()].sort((a, b) => b[1].total - a[1].total);
  const maxSerie = Math.max(1, ...series.map(([, x]) => x.total));
  const topPorMercado = mercadosOrd
    .map(([nombre]) => {
      const pm = posterMercado.get(nombre);
      if (!pm) return null;
      const [poster, total] = [...pm.entries()].sort((a, b) => b[1] - a[1])[0];
      return { mercado: nombre, poster, total };
    })
    .filter((x): x is { mercado: string; poster: string; total: number } => !!x);

  const todasFechas = [...total.dias].map((d) => d.split("|")[1]).sort();
  const primera = todasFechas[0];
  const ultima = todasFechas[todasFechas.length - 1];
  const sinDineroMap = new Map<string, number>();
  for (const d of diasSinDinero) {
    const ym = d.split("|")[1].slice(0, 7);
    sinDineroMap.set(ym, (sinDineroMap.get(ym) || 0) + 1);
  }
  const sinDineroPorMes = [...sinDineroMap.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const posters = (f: Fila) => f.a4 + f.a3;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Resumen del año</h1>
        <p className="text-gray-500 text-sm">Todos los mercados, de Marcello y de Nuria</p>
      </div>

      {anios.length > 1 && (
        <select
          value={anio}
          onChange={(e) => setAnio(e.target.value)}
          className="w-full text-sm font-medium border border-gray-200 rounded-xl py-2.5 px-3 focus:outline-none focus:border-black"
        >
          {anios.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      )}

      {total.dias.size === 0 ? (
        <p className="text-sm text-gray-400 text-center py-8">No hay datos de {anio}.</p>
      ) : (
        <>
          {/* Qué periodo cubre y qué falta */}
          <div className="text-[11px] text-amber-700 bg-amber-50 rounded-lg px-3 py-2 space-y-1">
            <p>La app tiene datos de {anio} desde el {fechaCorta(primera, t.months)} hasta el {fechaCorta(ultima, t.months)}. Lo anterior no está en la app.</p>
            {diasSinDinero.size > 0 && (
              <p>
                {diasSinDinero.size} días de mercado tienen pósters vendidos pero no tienen balance de dinero, así que su dinero no está sumado
                ({sinDineroPorMes.map(([ym, n]) => `${t.months[parseInt(ym.slice(5, 7)) - 1].slice(0, 3).toLowerCase()}: ${n}`).join(", ")}).
              </p>
            )}
            {historicos.some((h) => delAnio(h.fecha)) && (
              <p>Los ingresos de antes de los balances ({historicos.filter((h) => delAnio(h.fecha)).length} días) no traen gastos.</p>
            )}
          </div>

          {/* Totales del año */}
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-white border border-gray-200 rounded-2xl p-4">
              <p className="text-xs text-gray-500">Ventas</p>
              <p className="text-xl font-bold text-green-600">{eur(total.ventas)}</p>
            </div>
            <div className="bg-white border border-gray-200 rounded-2xl p-4">
              <p className="text-xs text-gray-500">Gastos de mercado</p>
              <p className="text-xl font-bold text-red-600">{eur(total.gastos)}</p>
            </div>
          </div>
          <div className="bg-white border-2 border-black rounded-2xl p-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-bold text-gray-900">Neto del año</p>
              <p className="text-[11px] text-gray-400">{total.dias.size} días de mercado</p>
            </div>
            <p className={`text-2xl font-bold ${total.neto >= 0 ? "text-green-600" : "text-red-600"}`}>
              {total.neto >= 0 ? "+" : ""}{eur(total.neto)}
            </p>
          </div>
          <div className="bg-white border border-gray-200 rounded-2xl p-4 flex items-center justify-between">
            <div>
              <p className="text-sm font-bold text-gray-900">Pósters vendidos</p>
              <p className="text-[11px] text-gray-400">{total.a4} A4 · {total.a3} A3</p>
            </div>
            <p className="text-2xl font-bold text-gray-900">{posters(total)}</p>
          </div>

          {/* Por mercado */}
          <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
            <p className="text-xs font-bold uppercase tracking-wider text-gray-500 px-4 pt-4 pb-2">Por mercado</p>
            {mercadosOrd.map(([nombre, f], idx) => {
              const perfil = perfilDe(nombre);
              return (
                <div key={nombre} className={`px-4 py-3 ${idx < mercadosOrd.length - 1 ? "border-b border-gray-100" : ""}`}>
                  <div className="flex justify-between items-baseline gap-2">
                    <p className="text-sm font-semibold text-gray-900">
                      {nombre}
                      {perfil && (
                        <span className="ml-2 text-[10px] font-medium text-gray-500 bg-gray-100 rounded-full px-2 py-0.5">
                          {perfil === "nuria" ? "Nuria" : "Marcello"}
                        </span>
                      )}
                    </p>
                    <p className="text-sm font-semibold text-green-600">{eur(f.ventas)}</p>
                  </div>
                  <p className="text-[11px] text-gray-400 mt-0.5">
                    {f.dias.size} días · {posters(f)} pósters ({f.a4} A4 · {f.a3} A3) · gastos {eur(f.gastos)} ·{" "}
                    <span className={f.neto >= 0 ? "text-green-600" : "text-red-600"}>neto {f.neto >= 0 ? "+" : ""}{eur(f.neto)}</span>
                  </p>
                </div>
              );
            })}
          </div>

          {/* Por mes */}
          <div className="bg-white border border-gray-200 rounded-2xl p-4 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-gray-500">Por mes</p>
            {mesesOrd.map(([ym, f]) => (
              <div key={ym}>
                <div className="flex justify-between items-baseline mb-1">
                  <span className="text-sm text-gray-700 capitalize">{t.months[parseInt(ym.slice(5, 7)) - 1]}</span>
                  <span className="text-sm font-semibold text-green-600">{eur(f.ventas)}</span>
                </div>
                <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                  <div className="h-full rounded-full bg-green-500" style={{ width: `${Math.round((f.ventas / maxMes) * 100)}%` }} />
                </div>
                <p className="text-[11px] text-gray-400 mt-0.5">
                  {posters(f)} pósters · {f.dias.size} días · neto {f.neto >= 0 ? "+" : ""}{eur(f.neto)}
                </p>
              </div>
            ))}
          </div>

          {/* Diseños: cuál se movió más y cuál menos */}
          {ranking.length > 0 && (
            <>
              <p className="text-xs font-bold uppercase tracking-wider text-gray-500 pt-2">Diseños</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="bg-white border border-gray-200 rounded-2xl p-4">
                  <p className="text-xs text-gray-500">Diseños vendidos</p>
                  <p className="text-xl font-bold text-gray-900">{ranking.length}</p>
                </div>
                <div className="bg-white border border-gray-200 rounded-2xl p-4">
                  <p className="text-xs text-gray-500">Activos sin ninguna venta</p>
                  <p className="text-xl font-bold text-gray-900">{sinVentas.length}</p>
                </div>
              </div>

              {/* Ranking completo */}
              <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500 px-4 pt-4 pb-2">Los más vendidos</p>
                {rankingVisible.map((p, i) => (
                  <FilaPoster key={p.nombre} pos={i + 1} p={p} ultima={i === rankingVisible.length - 1} />
                ))}
                {ranking.length > 10 && (
                  <button onClick={() => setVerTodos(!verTodos)} className="w-full text-xs font-medium text-gray-500 py-3 border-t border-gray-100">
                    {verTodos ? "Ver solo los 10 primeros" : `Ver todos (${ranking.length})`}
                  </button>
                )}
              </div>

              {/* Los que menos se movieron */}
              <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500 px-4 pt-4 pb-2">Los que menos se movieron</p>
                {menosVendidos.map((p, i) => (
                  <FilaPoster key={p.nombre} pos={ranking.length - i} p={p} ultima={i === menosVendidos.length - 1} />
                ))}
              </div>

              {/* Sin ninguna venta */}
              {sinVentas.length > 0 && (
                <div className="bg-white border border-gray-200 rounded-2xl p-4 space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider text-gray-500">Activos sin ninguna venta en {anio}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {sinVentas.map((p) => (
                      <span key={p.nombre} className="text-xs text-gray-700 bg-gray-100 rounded-full px-2.5 py-1 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: p.series?.color || "#6B7280" }} />
                        {p.nombre}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Por serie */}
              <div className="bg-white border border-gray-200 rounded-2xl p-4 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-gray-500">Por serie</p>
                {series.map(([nombre, x]) => (
                  <div key={nombre}>
                    <div className="flex justify-between items-baseline mb-1">
                      <span className="text-sm text-gray-700 flex items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: x.color }} />
                        {nombre}
                      </span>
                      <span className="text-sm font-semibold text-gray-900">
                        {x.total} <span className="text-[11px] font-normal text-gray-400">({Math.round((x.total / Math.max(1, posters(total))) * 100)}%)</span>
                      </span>
                    </div>
                    <div className="h-2 bg-gray-100 rounded-full overflow-hidden">
                      <div className="h-full rounded-full" style={{ width: `${Math.round((x.total / maxSerie) * 100)}%`, background: x.color }} />
                    </div>
                  </div>
                ))}
              </div>

              {/* El más vendido de cada mercado */}
              {topPorMercado.length > 0 && (
                <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
                  <p className="text-xs font-bold uppercase tracking-wider text-gray-500 px-4 pt-4 pb-2">El más vendido en cada mercado</p>
                  {topPorMercado.map((x, i) => (
                    <div key={x.mercado} className={`flex justify-between items-center px-4 py-2.5 gap-2 ${i < topPorMercado.length - 1 ? "border-b border-gray-100" : ""}`}>
                      <div className="min-w-0">
                        <p className="text-xs text-gray-400">{x.mercado}</p>
                        <p className="text-sm text-gray-800 truncate">{x.poster}</p>
                      </div>
                      <p className="text-sm font-semibold text-gray-900 shrink-0">{x.total}</p>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

// Una fila del ranking de diseños: puesto, nombre con el color de su serie y A4 / A3
function FilaPoster({ pos, p, ultima }: { pos: number; p: { nombre: string; color: string; total: number; a4: number; a3: number }; ultima: boolean }) {
  return (
    <div className={`flex justify-between items-center px-4 py-2.5 ${ultima ? "" : "border-b border-gray-100"}`}>
      <p className="text-sm text-gray-800 min-w-0 truncate flex items-center">
        <span className="text-gray-400 mr-2 w-6 shrink-0 text-right">{pos}.</span>
        <span className="w-2 h-2 rounded-full shrink-0 mr-2" style={{ background: p.color }} />
        <span className="truncate">{p.nombre}</span>
      </p>
      <p className="text-sm shrink-0 ml-2">
        <span className="font-semibold text-gray-900">{p.total}</span>
        <span className="text-[11px] text-gray-400 ml-1.5">{p.a4} A4 · {p.a3} A3</span>
      </p>
    </div>
  );
}
