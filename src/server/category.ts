export const defaultCategories = [
  {
    name: "makan",
    description: "Makanan dan minuman, termasuk warung, restoran, kafe, dan bahan masakan.",
  },
  {
    name: "transport",
    description: "Transportasi dan perjalanan, termasuk bensin, ojek, taksi, parkir, dan tiket.",
  },
  {
    name: "belanja",
    description: "Barang kebutuhan rumah dan pribadi, termasuk perlengkapan, pakaian, dan elektronik.",
  },
  {
    name: "tagihan",
    description: "Tagihan rutin dan langganan, termasuk listrik, air, internet, telepon, dan iuran.",
  },
] as const;

export function categoryKey(name: string): string {
  return name.trim().normalize("NFKC").toLocaleLowerCase("id-ID");
}
