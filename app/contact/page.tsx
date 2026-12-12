import Link from "next/link";
import { ContactForm } from "@/components/contact-form";
import { InfoPage } from "@/components/info-page";
import { getCommerceSettings } from "@/lib/commerce-settings";
import { supportAddress } from "@/lib/store-info";

export const metadata = {
  title: "Contact us",
  description: "Questions about an order, a return or anything else? Message the Street team.",
  alternates: { canonical: "/contact" },
};

export default async function ContactPage() {
  const email = supportAddress(await getCommerceSettings());
  return (
    <InfoPage eyebrow="Contact" title="Contact us" intro={<>Send a message and we will reply by email, or write to <a href={`mailto:${email}`}>{email}</a>. Looking for an answer fast? Try <Link href="/help">Help</Link>.</>}>
      <ContactForm supportEmail={email} />
    </InfoPage>
  );
}
