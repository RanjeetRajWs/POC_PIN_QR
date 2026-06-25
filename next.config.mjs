/** @type {import('next').NextConfig} */
const nextConfig = {
  // Disabled: StrictMode double-mounts components in dev, which Leaflet and
  // react-three-fiber (WebGL) don't tolerate cleanly — it caused "Context Lost"
  // and a Leaflet pan-after-unmount crash. The view-change code is also
  // hardened (effect-based, non-animated) so this isn't the only safeguard.
  reactStrictMode: false,
  // Keep the server-only DB/storage SDKs out of the bundler. @libsql/client has
  // an optional native dependency (`libsql`) that webpack shouldn't try to bundle;
  // externalizing it (and the Supabase SDK) sidesteps that.
  experimental: {
    serverComponentsExternalPackages: ["@libsql/client", "@supabase/supabase-js"],
  },
  webpack: (config) => {
    // react-konva's node build optionally requires the native `canvas` module,
    // which we don't use (we render in the browser). Stub it out.
    config.resolve.alias = { ...config.resolve.alias, canvas: false };
    return config;
  },
};

export default nextConfig;
