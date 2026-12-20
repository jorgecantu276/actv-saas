import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Suspense } from 'react';
import RouteProgress from '@/components/RouteProgress';
import "./globals.css";
import "./december.css";
import "./actv-controls.css";
import "./actv-records.css";
import "./actv-motion.css";
import "./admin-console.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const viewport: Viewport = {
  themeColor: "#10172d",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: "ACTV | Punto de venta",
  description: "Sistema de gestión de atletas, carreras e inscripciones para ACTV.",
  manifest: "/manifest-public.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "ACTV",
  },
  formatDetection: {
    telephone: false,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="es"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <link rel="apple-touch-icon" href="/icon-public.png" />
      </head>
      <body className="min-h-full flex flex-col">
        <Suspense fallback={null}><RouteProgress /></Suspense>
        {children}
        
        {/* MOTOR PWA: Registro del Service Worker */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js').then(
                    function(registration) {
                      console.log('PWA ServiceWorker registrado con éxito.');
                    },
                    function(err) {
                      console.log('Error al registrar ServiceWorker: ', err);
                    }
                  );
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
