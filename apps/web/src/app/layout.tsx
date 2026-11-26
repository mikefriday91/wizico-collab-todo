import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Collab Todo',
  description: 'Realtime collaborative todo list — NestJS + Next.js + Socket.IO',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased">{children}</body>
    </html>
  );
}
