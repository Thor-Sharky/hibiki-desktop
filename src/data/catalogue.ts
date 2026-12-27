export type Song = {
  id: string;
  title: string;
  artist: string;
  anime: string;
  kind: string;
  year: number;
  color: string;
  coverClass: string;
  coverGlyph: string;
  coverWord: string;
  availability: "metadata" | "local";
};

// Clearly labelled preview records. Catalogue imports use the Karaokebase JSON format.
export const demoSongs: Song[] = [
  { id: "gurenge", title: "Gurenge", artist: "LiSA", anime: "Demon Slayer: Kimetsu no Yaiba", kind: "Opening", year: 2019, color: "#ef7a68", coverClass: "cover-flame", coverGlyph: "紅", coverWord: "GURENGE", availability: "metadata" },
  { id: "idol", title: "Idol", artist: "YOASOBI", anime: "Oshi no Ko", kind: "Opening", year: 2023, color: "#b47bdb", coverClass: "cover-star", coverGlyph: "推", coverWord: "IDOL", availability: "metadata" },
  { id: "specialz", title: "SPECIALZ", artist: "King Gnu", anime: "Jujutsu Kaisen", kind: "Opening", year: 2023, color: "#d79657", coverClass: "cover-night", coverGlyph: "呪", coverWord: "SPECIALZ", availability: "metadata" },
  { id: "silhouette", title: "Silhouette", artist: "KANA-BOON", anime: "Naruto Shippuden", kind: "Opening", year: 2014, color: "#6488d2", coverClass: "cover-sky", coverGlyph: "影", coverWord: "SILHOUETTE", availability: "metadata" },
  { id: "blue-bird", title: "Blue Bird", artist: "Ikimono-gakari", anime: "Naruto Shippuden", kind: "Opening", year: 2008, color: "#65b9c8", coverClass: "cover-water", coverGlyph: "青", coverWord: "BLUE BIRD", availability: "metadata" },
  { id: "again", title: "again", artist: "YUI", anime: "Fullmetal Alchemist: Brotherhood", kind: "Opening", year: 2009, color: "#ca745a", coverClass: "cover-paper", coverGlyph: "焔", coverWord: "AGAIN", availability: "metadata" },
  { id: "cruel-thesis", title: "A Cruel Angel's Thesis", artist: "Yoko Takahashi", anime: "Neon Genesis Evangelion", kind: "Opening", year: 1995, color: "#c07eb5", coverClass: "cover-signal", coverGlyph: "天", coverWord: "THESIS", availability: "metadata" },
  { id: "lost-in-paradise", title: "LOST IN PARADISE", artist: "ALI feat. AKLO", anime: "Jujutsu Kaisen", kind: "Ending", year: 2020, color: "#6bb19c", coverClass: "cover-green", coverGlyph: "楽", coverWord: "PARADISE", availability: "metadata" },
];

export const catalogueSongs = demoSongs;
export const catalogueIsImported = false;
