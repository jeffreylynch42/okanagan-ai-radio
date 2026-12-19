import type { Metadata } from "next";
import Link from "next/link";
import { SUPPORT_EMAIL } from "@/lib/app-links";
import { CALLIN_KEEP_DAYS } from "@/lib/callin-model";

export const metadata: Metadata = {
  title: "Privacy policy",
  alternates: { canonical: "/privacy" },
  openGraph: {
    type: "website",
    url: "/privacy",
    siteName: "Okanagan Radio",
    title: "Privacy policy · Okanagan Radio",
    description: "What Okanagan Radio collects through the website and the app, and what it doesn't.",
    images: ["/og-image.png"],
  },
  description: "What Okanagan Radio collects through the website and the app, and what it doesn't.",
};

const UPDATED = "December 15, 2026";

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl space-y-6 px-5 pb-16 pt-[calc(2rem+env(safe-area-inset-top,0px))] text-foreground">
      <p className="text-xs font-medium uppercase tracking-[0.22em] text-primary">Okanagan Radio</p>
      <h1 className="font-display text-4xl leading-tight">Privacy policy</h1>
      <p className="text-sm text-muted-foreground">Last updated {UPDATED}. This covers okanaganradio.com and the Okanagan Radio app for iPhone and Android.</p>

      <Section title="The short version">
        <p>
          There are no accounts, no ads, and no tracking. We don&apos;t sell or share anything about you. The station only keeps what it
          needs to play the radio, count listeners, take song votes, and put call-ins on the air.
        </p>
      </Section>

      <Section title="What we collect">
        <ul className="list-disc space-y-2 pl-5">
          <li>
            <strong>A random device ID.</strong> The website or app makes up a random number the first time you open it. It tells the
            station how many people are listening right now and keeps your song votes to one per song. It isn&apos;t linked to your name,
            phone number, or any account.
          </li>
          <li>
            <strong>Song votes.</strong> Your thumbs up or down on a song, stored against that random ID. Votes nudge how often a song plays.
          </li>
          <li>
            <strong>Call-ins, only if you send one.</strong> When you tap Record a call, the microphone records up to 30 seconds and sends
            it to the station with the first name you typed, if any. The recording is converted to text so the hosts can react to it, then it may be played on the air for everyone listening. Recordings and their text are deleted
            about {CALLIN_KEEP_DAYS} days after they air.
          </li>
          <li>
            <strong>Basic connection details.</strong> Like any website, the server sees your IP address and browser or app type. We use
            them only to stop spam (for example, limiting how many calls one connection can send in an hour) and to count listeners by
            device type. We don&apos;t keep a history of where you are.
          </li>
        </ul>
      </Section>

      <Section title="What we don't do">
        <ul className="list-disc space-y-2 pl-5">
          <li>No tracking across other apps or websites, and no advertising IDs.</li>
          <li>No location, contacts, photos, or anything else on your phone.</li>
          <li>The microphone is never used unless you tap Record a call.</li>
          <li>No selling or sharing of your data with advertisers or data brokers.</li>
        </ul>
      </Section>

      <Section title="Services we use">
        <p>
          The station runs on Render (hosting). Call-in recordings are sent to OpenAI only to turn speech into text. Neither uses your data for advertising.
        </p>
      </Section>

      <Section title="Children">
        <p>The station is for a general audience. Kids under 13 shouldn&apos;t send call-ins without a parent&apos;s OK.</p>
      </Section>

      <Section title="Your choices">
        <p>
          You can listen without ever voting or calling in. You can turn off microphone access any time in your phone&apos;s Settings.
          Deleting the app or clearing the site&apos;s data removes the random device ID. If you want a call-in removed before it airs
          or after, {SUPPORT_EMAIL ? (
            <>
              email <a className="underline" href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
            </>
          ) : (
            <>send another call-in asking for it, with the name you used</>
          )}{" "}
          and we&apos;ll take care of it.
        </p>
      </Section>

      <Section title="Changes">
        <p>If this policy changes, the new version will be posted on this page with a new date.</p>
      </Section>

      <p className="pt-4 text-sm">
        <Link className="underline" href="/">
          Back to the station
        </Link>
      </p>
    </main>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 text-[15px] leading-relaxed">
      <h2 className="font-display text-2xl">{title}</h2>
      {children}
    </section>
  );
}
