"use client";
import { useRef, useState } from "react";
import { Camera, ImagePlus, Loader2 } from "lucide-react";

// Shrinks the chosen picture to 900 px on the long side, saves it as a JPEG, uploads it, and reports the new address.
async function shrink(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext("2d")!; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("shrink"))), "image/jpeg", 0.84));
}
export async function uploadPhoto(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Use a JPG, PNG or WebP picture");
  if (file.size > 15 * 1024 * 1024) throw new Error("That picture is very large. Pick one under 15 MB.");
  const r = await fetch("/api/media", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: await shrink(file) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message ?? "Could not upload the picture");
  return j.data.url;
}

export default function PhotoPicker({ value, onChange, label = "Dish photo" }: { value?: string; onChange: (url: string) => void; label?: string }) {
  const ref = useRef<HTMLInputElement>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  async function pick(f?: File) {
    if (!f) return; setErr(""); setBusy(true);
    try { onChange(await uploadPhoto(f)); } catch (e: any) { setErr(e.message); } finally { setBusy(false); if (ref.current) ref.current.value = ""; }
  }
  return (
    <div className="flex items-center gap-4">
      <button type="button" onClick={() => ref.current?.click()} className="w-28 h-28 rounded-2xl overflow-hidden grid place-items-center shrink-0 press border-2 border-dashed border-line bg-alt" aria-label={label}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {value ? <img src={value} alt="" className="w-full h-full object-cover" /> : <ImagePlus size={28} className="text-ink3" />}
      </button>
      <div className="min-w-0">
        <button type="button" className="btn press" disabled={busy} onClick={() => ref.current?.click()}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />}{value ? "Change photo" : "Add photo"}</button>
        <p className="t-small mt-2">Pick a picture from this device, or take one with the camera. It is made smaller for you.</p>
        {err && <p role="alert" className="text-[13px] font-semibold mt-1" style={{ color: "var(--danger)" }}>{err}</p>}
      </div>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
    </div>
  );
}
