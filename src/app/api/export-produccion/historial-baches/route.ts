// src/app/api/export-produccion/historial-baches/route.ts
// GET — lista los registros de OpgLog de un rango de fechas con su filtro asociado,
//        ordenados del más reciente al más antiguo. Sin rango, los últimos 30 días.

import { NextResponse } from "next/server";
import { auth }          from "@/lib/auth";
import { prisma }        from "@/lib/prisma";
import { headers }       from "next/headers";

const DIAS_POR_DEFECTO = 30;

function parseFecha(valor: string | null): Date | null {
  if (!valor) return null;
  const fecha = new Date(valor);
  return Number.isNaN(fecha.getTime()) ? null : fecha;
}

export async function GET(req: Request) {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });

  const url    = new URL(req.url);
  const modulo = url.searchParams.get("modulo") ?? "";
  const search = url.searchParams.get("search") ?? "";
  const page   = Math.max(1, Number(url.searchParams.get("page") ?? "1"));
  const limit  = 50;
  const skip   = (page - 1) * limit;

  const desde = parseFecha(url.searchParams.get("desde"))
    ?? new Date(Date.now() - DIAS_POR_DEFECTO * 24 * 60 * 60 * 1000);
  const hasta = parseFecha(url.searchParams.get("hasta"));

  const where: Record<string, unknown> = {
    createdAt: hasta ? { gte: desde, lte: hasta } : { gte: desde },
  };

  if (modulo) {
    where.filtro = { modulo };
  }

  if (search) {
    where.OR = [
      { numeroBache: { contains: search } },
      { filtro: { nombre:    { contains: search } } },
      { filtro: { modulo:    { contains: search } } },
    ];
  }

  const [total, logs] = await Promise.all([
    prisma.opgLog.count({ where }),
    prisma.opgLog.findMany({
      where,
      // Solo las columnas que muestra la tabla: los XML y las respuestas del ERP son muy pesados.
      select: {
        id:                      true,
        tipoDocumento:           true,
        numeroOpg:               true,
        numeroBache:             true,
        filtroId:                true,
        estadoOrdenProduccion:   true,
        estadoConsumoProduccion: true,
        estadoEntregaProduccion: true,
        intentos:                true,
        createdAt:               true,
        filtro: {
          select: {
            id:              true,
            nombre:          true,
            modulo:          true,
            centroOperacion: true,
            fecha:           true,
          },
        },
        _count: {
          select: { desmarques: true },
        },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: limit,
    }),
  ]);

  return NextResponse.json({ logs, total, page, limit });
}
