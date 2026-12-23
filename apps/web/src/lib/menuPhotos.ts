// Fotos ilustrativas do catálogo de demonstração. Fontes em FOTOS.md.
const photos = new Map<string, string>([
  [
    "Double Smash Cheddar",
    "double"
  ],
  [
    "Classic Smash Salada",
    "salada"
  ],
  [
    "Bacon Monster Artesanal",
    "bacon"
  ],
  [
    "Batata Frita Média",
    "fritas"
  ],
  [
    "Batata Cheddar & Bacon",
    "fritas-cheddar"
  ],
  [
    "Refrigerante Lata 350ml",
    "lata"
  ],
  [
    "Milkshake Ovomaltine 400ml",
    "milkshake"
  ],
  [
    "Pizza Calabresa Defumada",
    "calabresa"
  ],
  [
    "Pizza Margherita Especial",
    "margherita"
  ],
  [
    "Pizza Frango com Catupiry",
    "frango"
  ],
  [
    "Pizza Quatro Queijos",
    "queijos"
  ],
  [
    "Pizza Portuguesa da Casa",
    "portuguesa"
  ]
]);
export const menuPhoto = (name: string) => photos.get(name.trim());
