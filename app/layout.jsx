import "./globals.css";

export const metadata = { title: "請假與加班問答" };

export default function RootLayout({ children }) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
