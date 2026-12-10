import {
  Baby,
  BookOpen,
  Briefcase,
  Car,
  CircleDollarSign,
  CreditCard,
  Dumbbell,
  Film,
  Gift,
  GraduationCap,
  HandCoins,
  HeartPulse,
  Home,
  Landmark,
  Laptop,
  Plane,
  Receipt,
  Repeat,
  Scale,
  School,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Truck,
  Utensils,
  Wallet,
  HelpCircle,
  EyeOff,
  ArrowLeftRight,
  type LucideIcon,
} from "lucide-react";

/**
 * Category icons in the Rocket Money style: a tinted circle with a line icon,
 * one per category, so a list reads at a glance before the words do.
 */
const CATEGORY: Record<string, { icon: LucideIcon; tint: string }> = {
  housing: { icon: Receipt, tint: "#60a5fa" },
  debt: { icon: Landmark, tint: "#a78bfa" },
  student_loan_f: { icon: GraduationCap, tint: "#a78bfa" },
  loan_repayment_da: { icon: HandCoins, tint: "#a78bfa" },
  interest_fees: { icon: CircleDollarSign, tint: "#f87171" },
  kids: { icon: Baby, tint: "#f472b6" },
  education: { icon: School, tint: "#fb923c" },
  family_care: { icon: HeartPulse, tint: "#f472b6" },
  groceries: { icon: ShoppingCart, tint: "#34d399" },
  dining: { icon: Utensils, tint: "#fb923c" },
  shopping: { icon: ShoppingBag, tint: "#facc15" },
  shopping_y: { icon: ShoppingBag, tint: "#f472b6" },
  shopping_f: { icon: ShoppingBag, tint: "#60a5fa" },
  home_garden: { icon: Home, tint: "#34d399" },
  gifts: { icon: Gift, tint: "#f472b6" },
  personal_care: { icon: Sparkles, tint: "#c084fc" },
  transport: { icon: Car, tint: "#38bdf8" },
  auto_insurance: { icon: Shield, tint: "#38bdf8" },
  subscriptions: { icon: Repeat, tint: "#c084fc" },
  entertainment: { icon: Film, tint: "#c084fc" },
  software: { icon: Laptop, tint: "#94a3b8" },
  health: { icon: HeartPulse, tint: "#f87171" },
  health_wellness: { icon: Dumbbell, tint: "#34d399" },
  travel: { icon: Plane, tint: "#38bdf8" },
  one_off: { icon: Truck, tint: "#94a3b8" },
  taxes: { icon: Landmark, tint: "#94a3b8" },
  legal: { icon: Scale, tint: "#94a3b8" },
  charity: { icon: HandCoins, tint: "#34d399" },
  cash_checks: { icon: Wallet, tint: "#94a3b8" },
  other: { icon: HelpCircle, tint: "#94a3b8" },
  bankforge: { icon: Briefcase, tint: "#fbbf24" },
  card_payment: { icon: CreditCard, tint: "#94a3b8" },
  not_spending: { icon: ArrowLeftRight, tint: "#94a3b8" },
  income: { icon: CircleDollarSign, tint: "#8fd6a6" },
  investment: { icon: BookOpen, tint: "#94a3b8" },
  pass_through: { icon: ArrowLeftRight, tint: "#94a3b8" },
  ignored: { icon: EyeOff, tint: "#94a3b8" },
  christmas_2026: { icon: Gift, tint: "#ef4444" },
  evaluna: { icon: Baby, tint: "#c084fc" },
  misc_income: { icon: CircleDollarSign, tint: "#8fd6a6" },
};

export function CategoryIcon({ groupKey, size = 32 }: { groupKey: string | null; size?: number }) {
  const c = (groupKey && CATEGORY[groupKey]) || { icon: HelpCircle, tint: "#94a3b8" };
  const Icon = c.icon;
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full"
      style={{ width: size, height: size, background: `${c.tint}26`, color: c.tint }}
      aria-hidden
    >
      <Icon style={{ width: size * 0.5, height: size * 0.5 }} strokeWidth={2} />
    </span>
  );
}

/** Known merchants and lenders in their own colours; others get a steady colour from their name. */
const BRAND: Array<[RegExp, string, string]> = [
  [/whole foods/i, "#00674b", "W"],
  [/costco/i, "#e31837", "C"],
  [/netflix/i, "#e50914", "N"],
  [/1password/i, "#0572ec", "1"],
  [/amazon/i, "#ff9900", "a"],
  [/publix/i, "#3f8f29", "P"],
  [/chase/i, "#117aca", "C"],
  [/bank of america/i, "#e31837", "B"],
  [/citi/i, "#056dae", "C"],
  [/capital one/i, "#d03027", "C"],
  [/discover/i, "#ff6000", "D"],
  [/wells fargo/i, "#d71e28", "W"],
  [/amex|american express/i, "#2e77bb", "A"],
  [/macy/i, "#e21a2c", "M"],
  [/synchrony/i, "#3b3b3b", "S"],
  [/best buy/i, "#0046be", "B"],
  [/toyota/i, "#eb0a1e", "T"],
  [/florida power|fpl/i, "#0072bc", "F"],
  [/department of education/i, "#1f3a68", "E"],
  [/rocket money/i, "#c8102e", "R"],
  [/lemonade/i, "#ff0083", "L"],
  [/brightwheel/i, "#7c3aed", "B"],
  [/payroll|truist pay/i, "#16a34a", "$"],
];

function hashColor(s: string): string {
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `hsl(${h % 360} 45% 45%)`;
}

export function MerchantAvatar({ name, size = 36 }: { name: string; size?: number }) {
  const hit = BRAND.find(([re]) => re.test(name));
  const bg = hit ? hit[1] : hashColor(name.toLowerCase());
  const letter = hit ? hit[2] : (name.match(/[A-Za-z0-9]/)?.[0] ?? "?").toUpperCase();
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white"
      style={{ width: size, height: size, background: bg, fontSize: size * 0.42 }}
      aria-hidden
    >
      {letter}
    </span>
  );
}
