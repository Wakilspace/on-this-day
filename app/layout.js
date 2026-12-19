import "./globals.css";

export const metadata = {
  title: "On This Day: sky & headlines",
  description: "NASA picture of the day, Guardian news from years ago and Wikipedia history for any date. Keys stay on the server.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
