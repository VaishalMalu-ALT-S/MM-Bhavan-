"use client";
import { useState } from "react";

type Kind = "dosa" | "idli" | "vada" | "poori" | "meals" | "drink" | "sweet" | "bowl";
const KIND: [RegExp, Kind][] = [
  [/idli/i, "idli"], [/dosa|uttapam|uthappam|roast|adai|pesarattu/i, "dosa"], [/vada|bonda|bajji|pakoda/i, "vada"],
  [/poori|puri|chapati|chapathi|parotta|paratha|bhatura/i, "poori"], [/coffee|tea|chai|juice|lassi|buttermilk|milk|soda|lime|drink|badam|rose/i, "drink"],
  [/pak|payasam|halwa|jamun|kesari|ladoo|laddu|sweet|jilebi|jalebi|burfi|mysore/i, "sweet"], [/meal|thali|combo|rice|sambar|curd|tiffin|pongal|biryani/i, "meals"],
];
export function kindOf(name = ""): Kind { return KIND.find(([r]) => r.test(name))?.[1] ?? "bowl"; }

const BG: Record<Kind, [string, string]> = {
  dosa: ["#FBE3B5", "#F4C46E"], idli: ["#E4EFD9", "#C4DDA8"], vada: ["#F8DDC2", "#EDB27E"], poori: ["#FCE8BE", "#F2C46B"],
  meals: ["#E6EBD2", "#BFD29A"], drink: ["#F3E2D2", "#DDB48F"], sweet: ["#FBE6C8", "#F0BE7A"], bowl: ["#EEE6D6", "#D8C7A5"],
};
const plate = <><ellipse cx="100" cy="112" rx="70" ry="9" fill="#000" opacity=".12" /><ellipse cx="100" cy="100" rx="68" ry="22" fill="#fff" /><ellipse cx="100" cy="100" rx="56" ry="16" fill="#F6F2EA" /></>;
const bowl = (x: number, y: number, c: string) => <g><ellipse cx={x} cy={y + 5} rx="15" ry="4" fill="#000" opacity=".12" /><path d={`M${x - 15} ${y - 4} h30 a15 11 0 0 1 -30 0z`} fill="#fff" /><ellipse cx={x} cy={y - 4} rx="15" ry="5" fill={c} /></g>;

const ART: Record<Kind, React.ReactNode> = {
  dosa: <>{plate}
    <ellipse cx="100" cy="88" rx="62" ry="10" fill="#7BA05B" opacity=".9" />
    <path d="M38 84 C 60 40, 150 36, 168 80 C 140 92, 70 96, 38 84z" fill="#D9892F" /><path d="M42 82 C 66 48, 146 44, 164 79 C 138 88, 74 91, 42 82z" fill="#F0B04F" />
    <path d="M58 72 q22 -14 46 -14 M70 80 q30 -12 66 -8 M84 66 q20 -6 42 -2" stroke="#C97A22" strokeWidth="2.2" fill="none" strokeLinecap="round" opacity=".7" />
    {bowl(52, 104, "#FFF8EC")}{bowl(148, 104, "#E87B2B")}</>,
  idli: <>{plate}
    {[[74, 90], [126, 90], [100, 78]].map(([x, y], i) => <g key={i}><ellipse cx={x} cy={y + 8} rx="26" ry="8" fill="#000" opacity=".08" /><path d={`M${x - 26} ${y + 6} a26 24 0 0 1 52 0z`} fill="#FFFDF7" /><path d={`M${x - 20} ${y - 6} a20 14 0 0 1 22 -8`} stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" opacity=".9" /><path d={`M${x - 26} ${y + 6} h52`} stroke="#E8E0CF" strokeWidth="3" /></g>)}
    {bowl(160, 106, "#E87B2B")}</>,
  vada: <>{plate}
    {[[76, 92], [126, 86]].map(([x, y], i) => <g key={i}><ellipse cx={x} cy={y + 6} rx="30" ry="9" fill="#000" opacity=".1" /><ellipse cx={x} cy={y} rx="30" ry="18" fill="#B4661E" /><ellipse cx={x} cy={y - 3} rx="28" ry="15" fill="#D98B35" /><ellipse cx={x} cy={y - 3} rx="9" ry="5" fill="#F6F2EA" /><path d={`M${x - 20} ${y - 10} q10 -6 22 -4`} stroke="#F2B35E" strokeWidth="3" fill="none" strokeLinecap="round" /></g>)}
    {bowl(158, 108, "#FFF8EC")}</>,
  poori: <>{plate}
    {[[78, 86], [122, 80]].map(([x, y], i) => <g key={i}><ellipse cx={x} cy={y + 6} rx="28" ry="9" fill="#000" opacity=".1" /><ellipse cx={x} cy={y} rx="28" ry="20" fill="#D79433" /><ellipse cx={x} cy={y - 4} rx="26" ry="16" fill="#F3BF5A" /><path d={`M${x - 14} ${y - 8} q14 -8 28 0`} stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".6" /></g>)}
    {bowl(160, 108, "#E5A22C")}</>,
  meals: <>
    <ellipse cx="100" cy="116" rx="70" ry="8" fill="#000" opacity=".12" /><ellipse cx="100" cy="82" rx="74" ry="34" fill="#CFD3D6" /><ellipse cx="100" cy="80" rx="70" ry="31" fill="#F3F5F6" />
    <ellipse cx="100" cy="74" rx="22" ry="12" fill="#fff" /><path d="M80 74 q20 -16 40 0z" fill="#FFFDF7" />
    {[[50, 80, "#E87B2B"], [66, 100, "#7BA05B"], [134, 100, "#C0452B"], [150, 80, "#E5C24C"], [100, 100, "#F2EFE4"]].map(([x, y, c], i) => <g key={i}><ellipse cx={x as number} cy={(y as number) + 2} rx="13" ry="6" fill="#B9BEC2" /><ellipse cx={x as number} cy={y as number} rx="12" ry="5.5" fill={c as string} /></g>)}</>,
  drink: <>
    <ellipse cx="100" cy="118" rx="44" ry="7" fill="#000" opacity=".12" />
    <path d="M70 52 h60 l-6 62 q-24 8 -48 0z" fill="#CFD3D6" /><path d="M74 56 h52 l-5 54 q-21 6 -42 0z" fill="#EFF1F2" />
    <path d="M76 66 h48 l-3 42 q-21 5 -42 0z" fill="#8C5330" /><path d="M76 66 h48 l-1 12 h-46z" fill="#C89065" />
    <path d="M62 50 q38 -20 76 0" stroke="#fff" strokeWidth="5" fill="none" strokeLinecap="round" opacity=".0" />
    <path d="M90 40 q-6 -10 0 -18 M110 40 q-6 -10 0 -18" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".7" />
    <ellipse cx="150" cy="108" rx="22" ry="6" fill="#fff" opacity=".9" /><path d="M134 100 h32 l-3 8 h-26z" fill="#E9E3D6" /></>,
  sweet: <>{plate}
    {[[72, 92], [110, 86], [146, 94]].map(([x, y], i) => <g key={i}><path d={`M${x} ${y - 20} L${x + 24} ${y} L${x} ${y + 14} L${x - 24} ${y}z`} fill="#C98420" /><path d={`M${x} ${y - 20} L${x + 24} ${y} L${x} ${y - 2} L${x - 24} ${y}z`} fill="#F0B63F" /><circle cx={x} cy={y - 6} r="3" fill="#fff" opacity=".6" /></g>)}</>,
  bowl: <>{plate}
    <path d="M60 78 h80 a40 28 0 0 1 -80 0z" fill="#C9743A" /><ellipse cx="100" cy="78" rx="40" ry="10" fill="#E5A15F" /><ellipse cx="100" cy="76" rx="30" ry="6" fill="#F2C27E" />
    <path d="M88 60 q-6 -10 0 -18 M108 60 q-6 -10 0 -18" stroke="#fff" strokeWidth="3" fill="none" strokeLinecap="round" opacity=".7" /></>,
};

// A dish photo. Without one, a drawn illustration of the kind of food shows, picked from the dish name, so a menu never looks empty.
export default function Dish({ src, name, code, className = "" }: { src?: string | null; name?: string; code?: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    const k = kindOf(name ?? code); const [a, b] = BG[k];
    return (
      <svg viewBox="0 0 200 130" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true" role="img">
        <defs><linearGradient id={`g-${k}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={a} /><stop offset="1" stopColor={b} /></linearGradient></defs>
        <rect width="200" height="130" fill={`url(#g-${k})`} />
        <circle cx="30" cy="24" r="40" fill="#fff" opacity=".25" /><circle cx="186" cy="118" r="50" fill="#fff" opacity=".15" />
        {ART[k]}
      </svg>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" className={`object-cover ${className}`} onError={() => setFailed(true)} loading="lazy" />;
}
