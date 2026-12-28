/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // خروجی خوداتکا برای انتشار روی ZCode Sites — سرور مستقل با node_modules حداقلی
  output: 'standalone',
};

export default nextConfig;
