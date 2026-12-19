import Link from "next/link";
import { StationApp } from "@/components/station-app";
import { SITE_DESCRIPTION, SITE_URL } from "@/app/layout";

const PLACES = ["Kelowna", "West Kelowna", "Penticton", "Vernon", "Lake Country"];

const FAQ: { q: string; a: string }[] = [
  {
    q: "What kind of music does Okanagan Radio play?",
    a: "One genre only: smooth, easy modern country, with clear vocals up front.",
  },
  {
    q: "Is Okanagan Radio live all the time?",
    a: "Yes. The station is live 24/7, and everyone listening hears the same song at the same moment, wherever they tune in.",
  },
  {
    q: "Does it keep playing when my phone is locked?",
    a: "Yes. Lock your phone or close the browser and the station keeps playing, straight into the next song.",
  },
  {
    q: "Is Okanagan Radio free?",
    a: "Yes. Listening is free on okanaganradio.com and in the Okanagan Radio app, with no account needed.",
  },
  {
    q: "Can I send in a request or call in?",
    a: "Yes. Use Ask the host to send a request, or record a short call-in, and the hosts may pick it up on the air.",
  },
];

const jsonLd = {
  "@context": "https://schema.org",
  "@type": "RadioStation",
  "@id": SITE_URL + "/#station",
  name: "Okanagan Radio",
  url: SITE_URL + "/",
  logo: SITE_URL + "/icon-512.png",
  image: SITE_URL + "/og-image.png",
  description: SITE_DESCRIPTION,
  genre: ["Country", "Smooth country", "Modern country"],
  inLanguage: "en-CA",
  isAccessibleForFree: true,
  address: {
    "@type": "PostalAddress",
    addressLocality: "Kelowna",
    addressRegion: "BC",
    addressCountry: "CA",
  },
  areaServed: [
    ...PLACES.map((name) => ({ "@type": "City", name })),
    { "@type": "Place", name: "Okanagan Valley" },
  ],
};

export default function Page() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }}
      />
      <StationApp />
      <section
        aria-labelledby="about-heading"
        className="mx-auto w-full max-w-5xl space-y-8 pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] pb-[max(2rem,env(safe-area-inset-bottom))] text-sm text-muted-foreground"
      >
        <div className="station-card space-y-3 p-5 sm:p-6">
          <h2 id="about-heading" className="font-display text-2xl text-foreground">
            About Okanagan Radio
          </h2>
          <p className="leading-relaxed">
            Okanagan Radio is a live internet radio station from Kelowna, BC, playing smooth, easy modern country around the
            clock. It&apos;s made for listeners in Kelowna, West Kelowna, Penticton, Vernon, Lake Country and across the Okanagan
            Valley.
          </p>
          <p className="leading-relaxed">
            The station is on the air 24/7, and everyone hears the same thing at the same moment. Between songs, hosts Whiskey
            Neeks and J Rock drop in with short weather, headlines and local updates from around the valley, and listeners can
            send requests or call in.
          </p>
        </div>

        <div className="station-card space-y-4 p-5 sm:p-6">
          <h2 className="font-display text-2xl text-foreground">Frequently asked questions</h2>
          <dl className="space-y-4">
            {FAQ.map((item) => (
              <div key={item.q}>
                <dt className="font-medium text-foreground">{item.q}</dt>
                <dd className="mt-1 leading-relaxed">{item.a}</dd>
              </div>
            ))}
          </dl>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs">
          <p>Okanagan Radio · Kelowna, BC · Live 24/7</p>
          <Link className="underline" href="/privacy">
            Privacy policy
          </Link>
        </footer>
      </section>
    </>
  );
}
