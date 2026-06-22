/** @type {import('next').NextConfig} */
const nextConfig = {
  // Disabled: StrictMode double-mounts components in dev, which Leaflet and
  // react-three-fiber (WebGL) don't tolerate cleanly — it caused "Context Lost"
  // and a Leaflet pan-after-unmount crash. The view-change code is also
  // hardened (effect-based, non-animated) so this isn't the only safeguard.
  reactStrictMode: false,
  // better-sqlite3 is a native module; keep it external to the server bundle.
  webpack: (config) => {
    config.externals = config.externals || [];
    config.externals.push({ "better-sqlite3": "commonjs better-sqlite3" });
    // react-konva's node build optionally requires the native `canvas` module,
    // which we don't use (we render in the browser). Stub it out.
    config.resolve.alias = { ...config.resolve.alias, canvas: false };
    return config;
  },
};

export default nextConfig;
