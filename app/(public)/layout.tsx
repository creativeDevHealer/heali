import { PublicFooter } from "@/components/shared/public-footer";
import { SiteHeader } from "@/components/shared/site-header";

// Public pages (discovery, articles, packages, about, contact, …) are shared
// between guests and logged-in users. A signed-in user keeps their own chrome
// (avatar + nav) instead of the marketing login/register header — see
// SiteHeader, which the business landing page uses too.
export default function PublicLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <SiteHeader />
      <main>{children}</main>
      <PublicFooter />
    </>
  );
}
