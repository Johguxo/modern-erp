import type { NextConfig } from 'next';

// El entorno se valida al arrancar el servidor en src/instrumentation.ts.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  typedRoutes: true,
  // PDF del SOF (E5-H1): @react-pdf/renderer corre en Node y no se empaqueta. GCS (ADR-013): su
  // SDK tampoco (usa gRPC/HTTP de Node y cargas dinámicas). Sentry (ADR-014) instrumenta módulos de
  // Node en tiempo de carga y no se empaqueta.
  serverExternalPackages: ['@react-pdf/renderer', '@google-cloud/storage', '@sentry/node'],
  // Importación de catálogo (E2-H3): el archivo sube por una server action (límite de la historia: 2 MB).
  experimental: { serverActions: { bodySizeLimit: '3mb' } },
};

export default nextConfig;
