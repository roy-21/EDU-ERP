
export const settingsMenu = [
  {
    key: "general",
    title: "General Settings",
    description: "Support contact and maintenance mode.",
    href: "/admin/settings/general",
    icon: "⚙️",
  },
  {
    key: "institution",
    title: "Institution Profile",
    description: "The name and contact on every paper, email and page.",
    href: "/admin/settings/institution-profile",
    icon: "🏫",
  },
  {
    key: "calendar",
    title: "Academic Calendar",
    description: "The session every class, exam and result belongs to.",
    href: "/admin/settings/academic-calendar",
    icon: "📅",
  },
  {
    key: "timezone",
    title: "Date and Time",
    description: "How dates and times are written.",
    href: "/admin/settings/timezone",
    icon: "🌐",
  },
  {
    key: "language",
    title: "Language",
    description: "English or Bangla, and who may change it.",
    href: "/admin/settings/language",
    icon: "🌍",
  },
  {
    key: "theme",
    title: "Theme",
    description: "Light or dark, and who may change it.",
    href: "/admin/settings/theme",
    icon: "🎨",
  },
  {
    key: "branding",
    title: "Branding",
    description: "The name and colours people see on the screen.",
    href: "/admin/settings/branding",
    icon: "✨",
  },
  {
    key: "logo",
    title: "Logo",
    description: "Logos and the icon of the browser tab.",
    href: "/admin/settings/logo",
    icon: "🖼️",
  },
  {
    key: "smtp",
    title: "SMTP Settings",
    description: "Whether the server can send email.",
    href: "/admin/settings/smtp",
    icon: "📧",
  },
  {
    key: "sms",
    title: "SMS Gateway",
    description: "Whether the server can send SMS.",
    href: "/admin/settings/sms-gateway",
    icon: "📱",
  },
  {
    key: "payment",
    title: "Payment Gateway",
    description: "Whether people can pay online.",
    href: "/admin/settings/payment-gateway",
    icon: "💳",
  },
  {
    key: "backup",
    title: "Backup",
    description: "How your data is backed up.",
    href: "/admin/settings/backup",
    icon: "💾",
  },
];

const yesNo = { type: "checkbox", value: true };

// `hint` stands under a field. `empty` is what the page shows until a colour is chosen.
export const settingsPages = {
  general: {
    section: "general",
    title: "General Settings",
    description: "Whom people can ask for help, and maintenance mode.",
    fields: [
      { name: "supportEmail", label: "Support Email", type: "email", value: "", placeholder: "support@example.com" },
      { name: "supportPhone", label: "Support Phone", type: "text", value: "", placeholder: "+8801XXXXXXXXX" },
      { name: "maintenanceMode", label: "Maintenance Mode", type: "checkbox", value: false },
    ],
  },

  institution: {
    section: "institution",
    title: "Institution Profile",
    description: "The name and contact of your institution, the same everywhere in CERIMS.",
    fields: [
      { name: "institutionName", label: "Institution Name *", type: "text", value: "", required: true },
      { name: "shortName", label: "Short Name", type: "text", value: "", hint: "Shown at the top of the menu when there is no brand name." },
      { name: "institutionEmail", label: "Official Email", type: "email", value: "", placeholder: "info@example.com" },
      { name: "phone", label: "Phone Number", type: "text", value: "", placeholder: "+8801XXXXXXXXX" },
      { name: "website", label: "Website", type: "text", value: "", placeholder: "https://example.com" },
      { name: "address", label: "Address", type: "textarea", value: "" },
    ],
  },

  timezone: {
    section: "timezone",
    title: "Date and Time",
    description: "How dates and times are written on every screen and printed paper.",
    fields: [
      {
        name: "dateFormat", label: "Date", type: "select", value: "D MMM YYYY",
        options: [{ label: "31 Dec 2026", value: "D MMM YYYY" }, { label: "31/12/2026", value: "DD/MM/YYYY" }, { label: "12/31/2026", value: "MM/DD/YYYY" }, { label: "2026-12-31 (year first)", value: "YYYY-MM-DD" }],
      },
      { name: "timeFormat", label: "Time", type: "select", value: "24", options: [{ label: "15:30", value: "24" }, { label: "3:30 pm", value: "12" }] },
    ],
  },

  language: {
    section: "language",
    title: "Language Settings",
    description: "The language people see first.",
    fields: [
      { name: "defaultLanguage", label: "Language", type: "select", value: "en", options: [{ label: "English", value: "en" }, { label: "বাংলা (Bangla)", value: "bn" }] },
      { ...yesNo, name: "allowLanguageSwitch", label: "People may choose their own language" },
    ],
  },

  theme: {
    section: "theme",
    title: "Theme Settings",
    description: "Light or dark screens.",
    fields: [
      { name: "defaultTheme", label: "Theme", type: "select", value: "light", options: [{ label: "Light", value: "light" }, { label: "Dark", value: "dark" }, { label: "As the device", value: "system" }] },
      { ...yesNo, name: "allowThemeSwitch", label: "People may choose their own theme" },
    ],
  },

  branding: {
    section: "branding",
    title: "Branding Settings",
    description: "What people see at the top of every screen, and its colours.",
    fields: [
      { name: "brandName", label: "Brand Name", type: "text", value: "", placeholder: "CERIMS", maxLength: 40, hint: "Empty: the short name of the institution, or CERIMS." },
      { name: "tagline", label: "Tagline", type: "text", value: "", maxLength: 80 },
      { name: "primaryColor", label: "Main colour", type: "color", value: "", empty: "#2563eb", hint: "Buttons and links. It must be dark enough for white words." },
      { name: "secondaryColor", label: "Menu colour", type: "color", value: "", empty: "#0f172a", hint: "The menu and the sign-in page. A dark colour." },
    ],
  },

  logo: {
    section: "logo",
    title: "Logo Settings",
    description: "The pictures people know your institution by.",
    fields: [
      { name: "logo", label: "Logo", type: "file", value: null, hint: "On the portal and on printed papers." },
      { name: "darkLogo", label: "Logo for dark backgrounds", type: "file", value: null, hint: "On the menu and the sign-in page. Empty: the logo above, on a white tile." },
      { name: "favicon", label: "Browser tab icon", type: "file", value: null, hint: "A small square picture. Empty: the logo." },
    ],
  },
};
