import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});


// src/app/admin/layout.jsx
import AdminLayoutClient from "@/components/AdminLayoutClient";
import LookProvider from "@/components/LookProvider";
import { PAINT } from "@/lib/look-paint";

export const metadata = {
  title: "CERIMS Admin Panel",
  description: "CERIMS: Centralized Education Resource and Information Management System",
};

// এখানে searchParams প্রপস টি যুক্ত করা হলো
export default async function AdminLayout({ children, searchParams }) {
  // URL থেকে সার্চ কোয়েরি নিচ্ছি
  const query = searchParams?.q || "";

    return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/* The institution's colours, theme and language, before the first paint. */}
        <script dangerouslySetInnerHTML={{ __html: PAINT }} />
      </head>
      <body className="min-h-full flex flex-col">
        <LookProvider />
        <AdminLayoutClient searchQuery={query}>{children}</AdminLayoutClient>
      </body>
    </html>
  );

}


