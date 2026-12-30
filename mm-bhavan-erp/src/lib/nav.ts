import type { IconName } from "@/components/FigmaIcon";
import { Wallet, Bike, Users, Globe } from "lucide-react";

// `module` is the permission key from the requirements matrix; a link shows only when the role has at least view access.
export const NAV = [
  { href: "/dashboard", group: "", label: "Dashboard", icon: "dash", module: "dashboard", key: "dashboard" },
  { href: "/pos", group: "Selling", label: "POS Billing", icon: "pos", module: "pos", key: "pos" },
  { href: "/floor", group: "Selling", label: "Floor & Tables", icon: "table", module: "floor", key: "floor" },
  { href: "/orders", group: "Selling", label: "Orders", icon: "order", module: "orders", key: "orders" },
  { href: "/collections", group: "Money", label: "Collections", icon: Wallet, module: "collections", key: "collections" },
  { href: "/delivery", group: "Selling", label: "Delivery Orders", icon: Bike, module: "delivery", key: "delivery" },
  { href: "/customers", group: "Selling", label: "Customers", icon: Users, module: "customers", key: "customers" },
  { href: "/shift", group: "Money", label: "Cashier Shift", icon: "cash", module: "shift", key: "shift" },
  { href: "/kitchen", group: "Selling", label: "Kitchen Display", icon: "kds", module: "kds", key: "kds" },
  { href: "/menu", group: "Stock and kitchen", label: "Menu & Recipes", icon: "menu", module: "menu", key: "menu" },
  { href: "/inventory", group: "Stock and kitchen", label: "Inventory", icon: "box", module: "inventory", key: "inventory" },
  { href: "/purchase", group: "Stock and kitchen", label: "Purchase", icon: "cart", module: "purchase", key: "purchase" },
  { href: "/production", group: "Stock and kitchen", label: "Production", icon: "prod", module: "production", key: "production" },
  { href: "/finance", group: "Money", label: "Finance", icon: "fin", module: "finance", key: "finance" },
  { href: "/reports", group: "Insights", label: "MIS & Reports", icon: "chart", module: "mis", key: "mis" },
  { href: "/users", group: "Manage", label: "Users & Roles", icon: "users", module: "users", key: "users" },
  { href: "/branch", group: "Manage", label: "Branch Setup", icon: "store", module: "branch", key: "branch" },
  { href: "/settings", group: "Manage", label: "Settings", icon: "gear", module: "settings", key: "settings" },
  { href: "/platform", group: "Manage", label: "Platform", icon: Globe, module: "__platform", key: "platform" },
] as { href: string; group: string; label: string; icon: IconName | typeof Wallet; module: string; key: string }[];
