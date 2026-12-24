import React from 'react';
import {
  Baby, BookOpen, Cake, Car, Carrot, Cookie, CupSoda, Dumbbell, Flower2, Gem, Headphones, House, Package, PawPrint, Pill, Shirt, ShoppingBasket, Smartphone,
  Sparkles, ToyBrick, Wrench, type LucideIcon,
} from 'lucide-react';

/** Words in a category's name (English and Khmer) and the icon that stands in until it has a picture. First match wins. */
const ICONS: [RegExp, LucideIcon][] = [
  [/beverage|drink|coffee|tea\b|juice|ភេសជ្ជៈ|កាហ្វេ/i, CupSoda],
  [/snack|confection|candy|biscuit|នំចំណី/i, Cookie],
  [/baker|bread|cake|dessert|នំ/i, Cake],
  [/fresh|fruit|vegetable|meat|ផ្លែឈើ|បន្លែ/i, Carrot],
  [/grocer|pantry|food|rice|អាហារ|ម្ហូប/i, ShoppingBasket],
  [/health|pharma|medic|vitamin|ឱសថ|ថ្នាំ|សុខភាព/i, Pill],
  [/beauty|cosmetic|skin|hair|សម្រស់/i, Sparkles],
  [/fashion|apparel|cloth|shirt|wear|shoe|សម្លៀកបំពាក់|អាវ/i, Shirt],
  [/jewel|watch|គ្រឿងអលង្ការ/i, Gem],
  [/audio|headphone|speaker/i, Headphones],
  [/electronic|gadget|phone|digital|subscription|computer|អេឡិចត្រូនិច|ទូរស័ព្ទ/i, Smartphone],
  [/baby|kid|ទារក|កុមារ/i, Baby],
  [/toy|game/i, ToyBrick],
  [/\bpet|សត្វ/i, PawPrint],
  [/flower|garden|plant|ផ្កា/i, Flower2],
  [/sport|fitness|កីឡា/i, Dumbbell],
  [/book|station|សៀវភៅ/i, BookOpen],
  [/\bcar\b|auto|motor|រថយន្ត|ម៉ូតូ/i, Car],
  [/home|living|furniture|kitchen|ផ្ទះ/i, House],
  [/service|repair|សេវា/i, Wrench],
  [/^other$|ផ្សេង/i, Package],
];

export function categoryIcon(name: string): LucideIcon | null {
  return ICONS.find(([re]) => re.test(name))?.[1] ?? null;
}

export function CategoryIcon({ name, className, fallback = null }: { name: string; className?: string; fallback?: React.ReactNode }) {
  const Icon = categoryIcon(name);
  return Icon ? React.createElement(Icon, { className, strokeWidth: 1.75, 'aria-hidden': true }) : <>{fallback}</>;
}
