import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { headers } from "next/headers";
import "./globals.css";

const title = "Delima — Matrix Chat Client";
const description =
  "Delima is a Matrix chat client for teams. Send messages, join rooms, share files, and search encrypted conversations from your browser.";

const officialOrigin = "https://app.delima.im";

const baseMetadata: Metadata = {
  title,
  description,
  applicationName: "Delima",
  referrer: "strict-origin-when-cross-origin",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/delima-orb-256.png", type: "image/png", sizes: "256x256" },
    ],
    apple: [{ url: "/delima-orb-emerald.png", sizes: "1024x1024", type: "image/png" }],
  },
};

function requestOrigin(requestHeaders: Headers): URL {
  const forwardedHost = requestHeaders
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  const host = forwardedHost || requestHeaders.get("host") || "localhost:3000";
  const forwardedProtocol = requestHeaders
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const protocol =
    forwardedProtocol === "http" || forwardedProtocol === "https"
      ? forwardedProtocol
      : host.startsWith("localhost") || host.startsWith("127.0.0.1")
        ? "http"
        : "https";

  try {
    return new URL(`${protocol}://${host}`);
  } catch {
    return new URL("http://localhost:3000");
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const origin = requestOrigin(await headers());
  const socialImage = new URL("/og.png", origin).toString();
  const canonical = origin.hostname === "delima-matrix-client.delima-im.workers.dev"
    ? officialOrigin
    : origin.origin;

  return {
    ...baseMetadata,
    metadataBase: origin,
    alternates: { canonical },
    openGraph: {
      type: "website",
      url: origin,
      siteName: "Delima",
      title,
      description,
      images: [
        {
          url: socialImage,
          width: 1200,
          height: 630,
          alt: "Encrypted workplace messages connected across a long timeline",
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [socialImage],
    },
  };
}

export const viewport: Viewport = {
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f4f1" },
    { media: "(prefers-color-scheme: dark)", color: "#171916" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body
        className={`${GeistSans.variable} ${GeistMono.variable} antialiased`}
      >
        {children}
      </body>
    </html>
  );
}
