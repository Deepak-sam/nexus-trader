export const metadata = {
  title: "NEXUS — AI Trading System",
  description: "AI-powered paper trading with Claude, stop-loss, and Telegram alerts",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, padding: 0, background: "#02020c" }}>
        {children}
      </body>
    </html>
  );
}
