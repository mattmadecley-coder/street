export const shopCategories = [
  ["tops", "Apparel", "Tops", "Find graphic tees, zip-up hoodies and knits from independent labels. Filter by size and color to narrow the rack."],
  ["bottoms", "Apparel", "Bottoms", "Shop denim, sweats and trousers. Compare waist sizes and check each brand’s fit before choosing a pair."],
  ["outerwear", "Apparel", "Outerwear", "Browse lightweight layers, work jackets and heavier coats. Check the product notes for fabric and fit."],
  ["hats", "Accessories", "Hats", "Explore caps, beanies and fitted hats. Look for the size or adjustment details on each piece."],
  ["sneakers", "Footwear", "Sneakers", "Compare low-tops, high-tops and everyday sneakers. Use the size filter, then check the label’s sizing on the product page."],
  ["boots", "Footwear", "Boots", "Shop boots by size, color and price. See each pair up close for sole, hardware and material details."],
  ["belts", "Accessories", "Belts", "Find belts from independent makers. Check the length and buckle details before picking a size."],
  ["necklaces", "Jewelry", "Necklaces", "Explore chains and pendants. Check the length and materials to find a piece to wear alone or layer."],
].map(([slug, group, category, intro]) => ({ slug, group, category, intro }));

export function categoryLink(group: string, category: string) {
  const entry = shopCategories.find(item => item.group === group && item.category === category);
  return entry ? "/shop/" + entry.slug : "/catalog?" + new URLSearchParams({ group, category });
}
