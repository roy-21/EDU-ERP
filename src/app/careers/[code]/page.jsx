import CareersView from "./CareersView";

export const metadata = { title: "Careers" };

export default async function CareersPage({ params }) {
  const { code } = await params;
  return <CareersView code={code} />;
}
