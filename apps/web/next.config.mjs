import { fileURLToPath } from 'node:url';

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Emits .next/standalone with its own minimal node_modules, so the runtime
  // image does not need the pnpm workspace installed. Required by the
  // Dockerfile's runner stage.
  output: 'standalone',
  // The workspace root, not apps/web, is the trace root — otherwise Next warns
  // and may miss files that live in packages/. fileURLToPath, not .pathname:
  // the latter yields "/D:/exchange/" on Windows, which is not a usable path.
  outputFileTracingRoot: fileURLToPath(new URL('../../', import.meta.url)),
  // The web app is a pure client of the REST + WS backend; it ships no server
  // routes of its own, so nothing here proxies or rewrites to the API.
  //
  // These are read by the browser, so Next inlines them at BUILD time. A
  // deployed image therefore has to be built with the public API origin already
  // set (see the API_URL/WS_URL build args in the Dockerfile) — setting them
  // only as runtime variables leaves the bundle pointing at localhost.
  env: {
    NEXT_PUBLIC_API_URL: process.env.API_URL ?? 'http://localhost:4000',
    NEXT_PUBLIC_WS_URL: process.env.WS_URL ?? 'ws://localhost:4001',
  },
};

export default nextConfig;
