import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    {
      url: "https://okanaganradio.com/",
      changeFrequency: "daily",
      priority: 1,
    },
    {
      url: "https://okanaganradio.com/privacy",
      changeFrequency: "yearly",
      priority: 0.3,
    },
  ];
}
