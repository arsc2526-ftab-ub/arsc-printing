import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Enable React strict mode for development
  reactStrictMode: true,
  // The bounded upload parser loads pdf-lib inside a worker at runtime.
  outputFileTracingIncludes: {
    '/api/upload': [
      './node_modules/pdf-lib/**/*',
      './node_modules/@pdf-lib/**/*',
      './node_modules/pako/**/*',
      './node_modules/tslib/**/*',
    ],
  },
}

export default nextConfig
