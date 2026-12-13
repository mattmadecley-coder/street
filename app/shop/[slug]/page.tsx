import { connection } from "next/server";
import { notFound } from "next/navigation";
import CatalogPage from "@/app/catalog/page";
import { shopCategories } from "@/lib/shop-categories";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export function generateStaticParams() {
  return shopCategories.map(({ slug }) => ({ slug }));
}

async function lookup({ params }: Props) {
  const { slug } = await params;
  return shopCategories.find(item => item.slug === slug) ?? notFound();
}

export async function generateMetadata(props: Props) {
  const { category, intro, slug } = await lookup(props);
  return { title: category, description: intro, alternates: { canonical: "/shop/" + slug } };
}

export default async function CategoryPage(props: Props) {
  const { group, category } = await lookup(props);
  await connection();
  return <CatalogPage searchParams={Promise.resolve({ group, category })} />;
}
