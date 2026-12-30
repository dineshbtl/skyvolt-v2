import withPWAInit from "@ducanh2912/next-pwa";

const withPWA = withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === "development" || process.env.DISABLE_PWA === "1",
  register: true,
  skipWaiting: true,
  extendDefaultRuntimeCaching: true,
  fallbacks: {
    document: "/~offline",
  },
  workboxOptions: {
    runtimeCaching: [
      {
        // Cache local API routes (/api/installations/list, /api/surveys/list, etc.)
        urlPattern: ({ url }) => url.pathname.startsWith('/api/'),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'local-api-cache',
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 24 * 60 * 60, // 24 hours
          },
          cacheableResponse: {
            statuses: [0, 200, 206],
          },
          networkTimeoutSeconds: 5, // Fallback to cache if network doesn't respond in 5s
        },
      },
      {
        // Cache Supabase API requests (works for cloud supabase.co and self-hosted custom domains like /supabase/rest/v1/)
        urlPattern: /^https?:\/\/[^\/]+.*\/rest\/v1\/.*/i,
        handler: 'NetworkFirst',
        options: {
          cacheName: 'supabase-api-cache',
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 24 * 60 * 60, // 24 hours
          },
          cacheableResponse: {
            statuses: [0, 200, 206],
          },
          networkTimeoutSeconds: 5, // Fallback to cache if network doesn't respond in 5s
        },
      },
      {
        // Exclude Supabase Auth requests so sessions don't get messed up
        urlPattern: /^https?:\/\/[^\/]+.*\/auth\/.*/i,
        handler: 'NetworkOnly',
      },
      {
        urlPattern: /\/_next\/static\/chunks\/.+\.js$/i,
        handler: 'StaleWhileRevalidate',
        options: {
          cacheName: 'next-chunks',
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
      {
        urlPattern: /\/_next\/static\/css\/.+\.css$/i,
        handler: 'StaleWhileRevalidate',
        options: {
          cacheName: 'next-css',
          expiration: {
            maxEntries: 50,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
      {
        urlPattern: ({ request, url }) =>
          url.pathname.startsWith('/installations') &&
          (request.mode === 'navigate' ||
            request.headers.get('X-SolarEPC-Offline-Warm') === '1'),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'installations-pages',
          networkTimeoutSeconds: 3,
          expiration: {
            maxEntries: 512,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
      {
        urlPattern: ({ request, url }) =>
          url.pathname.startsWith('/surveys') &&
          (request.mode === 'navigate' ||
            request.headers.get('X-SolarEPC-Offline-Warm') === '1'),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'surveys-pages',
          networkTimeoutSeconds: 3,
          expiration: {
            maxEntries: 512,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          },
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
    ]
  }
});

const nextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  experimental: {
    serverActions: {
      bodySizeLimit: '50mb',
    },
    proxyClientMaxBodySize: '25mb',
  },
  async rewrites() {
    return [
      {
        source: '/mini',
        destination: 'http://127.0.0.1:3080/mini',
      },
      {
        source: '/mini/:path*',
        destination: 'http://127.0.0.1:3080/mini/:path*',
      },
    ]
  },
}

export default process.env.DISABLE_PWA === "1" ? nextConfig : withPWA(nextConfig)

