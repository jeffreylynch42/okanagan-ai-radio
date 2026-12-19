import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Okanagan Radio",
    short_name: "Okanagan Radio",
    description:
      "Smooth, easy modern country radio from Kelowna, BC. Live 24/7 across the Okanagan Valley.",
    start_url: "/",
    display: "standalone",
    background_color: "#07141c",
    theme_color: "#07141c",
    icons: [
      {
        src: "/icon-192.png?v=2",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon-512.png?v=2",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
    ],
  };
}
