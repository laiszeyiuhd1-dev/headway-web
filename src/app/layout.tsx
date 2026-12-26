import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "巴士路線表現監察系統",
  description: "巴士總站每小時預測班次間距統計與查詢平台",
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
