"use client";

import { brandOf, fileUrl, useLook } from "@/lib/look";

// The institution's logo, or the first letter of its name until it has one.
// onDark: the mark stands on a dark surface in both themes, so the logo for dark backgrounds is used.
export function BrandMark({ size = "h-8 w-8", onDark = false }) {
  const look = useLook();
  const own = onDark ? look.darkLogo : look.logo;
  const source = fileUrl(own || look.logo || look.darkLogo);
  if (!source) return <span aria-hidden="true" className={`${size} flex flex-none items-center justify-center rounded-lg bg-blue-600 text-sm font-bold text-white`}>{brandOf(look).charAt(0).toUpperCase()}</span>;
  // A logo made for light paper gets a light tile where the surface may be dark.
  // eslint-disable-next-line @next/next/no-img-element -- the picture comes from core-api and is already small
  return <img src={source} alt="" className={`${size} flex-none rounded-lg object-contain ${onDark && own ? "" : "bg-[#fff]"}`} />;
}

export const useBrand = () => {
  const look = useLook();
  return { name: brandOf(look), tagline: look.tagline || "", institution: look.institutionName || "", supportEmail: look.supportEmail || "", supportPhone: look.supportPhone || "" };
};

// Whom to ask for help, when the institution has said so.
export function SupportLine({ className = "" }) {
  const { supportEmail, supportPhone } = useBrand();
  if (!supportEmail && !supportPhone) return null;
  return (
    <p className={className}>
      <span>Need help?</span>{supportEmail && <> <a href={`mailto:${supportEmail}`} className="underline">{supportEmail}</a></>}{supportPhone && <> <a href={`tel:${supportPhone.replace(/[^\d+]/g, "")}`} className="underline">{supportPhone}</a></>}
    </p>
  );
}
