import type { ReactNode } from "react";
import { Footer, Header } from "@/components/storefront";
import "./info-page.css";

/** Plain page shell for Help, Contact, About and Size guide: header, a title, a narrow column of text, footer. */
export function InfoPage({ eyebrow, title, intro, children }: { eyebrow?: string; title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <main>
      <Header />
      <div className="info-shell">
        {eyebrow ? <p className="info-eyebrow">{eyebrow}</p> : null}
        <h1 className="info-title">{title}</h1>
        {intro ? <p className="info-intro">{intro}</p> : null}
        <div className="info-body">{children}</div>
      </div>
      <Footer />
    </main>
  );
}

/** One question that opens to its answer. Native <details>, so it works with a keyboard and a screen reader. */
export function Question({ question, children }: { question: string; children: ReactNode }) {
  return (
    <details className="info-question">
      <summary>{question}</summary>
      <div className="info-answer">{children}</div>
    </details>
  );
}
