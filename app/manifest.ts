import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Street — Independent streetwear",
    short_name: "Street",
    description: "Shop independent streetwear brands in one place. One checkout, worldwide shipping, 30-day returns.",
    start_url: "/",
    display: "standalone",
    background_color: "#f4f3ee",
    theme_color: "#101010",
    icons: [
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
