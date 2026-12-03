import { ViewTransition } from "react";
import { Nav, Footer } from "@/components/Chrome";
export default function LegalShell({ kicker, title, children }: { kicker: string; title: string; children: React.ReactNode }) {
  return (
    <>
      <Nav links={false} />
      {/* Entre deux pages du site : l'ancienne s'efface, la nouvelle monte (motion-site.css). */}
      <ViewTransition enter="tp-page-in" exit="tp-page-out" default="none">
        <main className="wrap legal">
          <span className="kicker">{kicker}</span>
          <h1>{title}</h1>
          {children}
        </main>
      </ViewTransition>
      <Footer />
    </>
  );
}
