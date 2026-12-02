export const metadata = {
  title: "ValueCompiler",
  description: "Ship pricing like you ship code.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
