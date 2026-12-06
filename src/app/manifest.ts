import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Okanagan AI Radio",
    short_name: "Okanagan Radio",
    description: "Internet radio from the Okanagan. Always on the air, and everyone hears the same thing at the same time.",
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
