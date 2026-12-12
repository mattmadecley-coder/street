import Link from "next/link";
import { InfoPage } from "@/components/info-page";

export const metadata = {
  title: "Size guide",
  description: "How to measure yourself and pick a size for streetwear from independent brands.",
  alternates: { canonical: "/size-guide" },
};

const TOPS = [
  ["XS", "34-36 in / 86-91 cm"],
  ["S", "36-38 in / 91-97 cm"],
  ["M", "38-41 in / 97-104 cm"],
  ["L", "41-44 in / 104-112 cm"],
  ["XL", "44-47 in / 112-119 cm"],
  ["XXL", "47-50 in / 119-127 cm"],
];

const BOTTOMS = [
  ["28", "28 in / 71 cm"],
  ["30", "30 in / 76 cm"],
  ["32", "32 in / 81 cm"],
  ["34", "34 in / 86 cm"],
  ["36", "36 in / 91 cm"],
  ["38", "38 in / 97 cm"],
];

export default function SizeGuidePage() {
  return (
    <InfoPage eyebrow="Help" title="Size guide" intro="Every brand cuts its own way, so treat this as a starting point. If the product page has the brand's own size chart, use that one.">
      <h2>How to measure</h2>
      <p><strong>Chest.</strong> Wrap a soft tape around the fullest part of your chest, under your arms, keeping it level.</p>
      <p><strong>Waist.</strong> Measure around your natural waist, where your pants usually sit. Keep the tape snug but not tight.</p>
      <p><strong>Tip.</strong> Not sure? Measure a hoodie or pair of pants you already like, laid flat, and compare it to the brand&rsquo;s chart.</p>

      <h2>Tops (chest)</h2>
      <div className="info-table-wrap">
        <table className="info-table">
          <thead><tr><th scope="col">Size</th><th scope="col">Your chest</th></tr></thead>
          <tbody>{TOPS.map(([size, range]) => <tr key={size}><th scope="row">{size}</th><td>{range}</td></tr>)}</tbody>
        </table>
      </div>

      <h2>Bottoms (waist)</h2>
      <div className="info-table-wrap">
        <table className="info-table">
          <thead><tr><th scope="col">Size</th><th scope="col">Your waist</th></tr></thead>
          <tbody>{BOTTOMS.map(([size, range]) => <tr key={size}><th scope="row">{size}</th><td>{range}</td></tr>)}</tbody>
        </table>
      </div>

      <h2>Between sizes?</h2>
      <p>For a relaxed, oversized fit, stay with your usual size or go up one. For a closer fit, go down one. Streetwear often runs boxy, so many people size down.</p>
      <p>Need help? <Link href="/contact">Ask us</Link> before you order. Unused items can also be <Link href="/returns">returned</Link>.</p>
    </InfoPage>
  );
}
