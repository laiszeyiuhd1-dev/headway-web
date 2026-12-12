import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "KMB 班次間距監察系統",
  description: "九巴總站每小時預測班次間距統計與查詢平台",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-Hant">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
