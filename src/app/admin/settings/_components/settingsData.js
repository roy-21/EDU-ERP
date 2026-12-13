
export const settingsMenu = [
  {
    key: "general",
    title: "General Settings",
    description: "Manage institution-wide application preferences.",
    href: "/admin/settings/general",
    icon: "⚙️",
  },
  {
    key: "institution",
    title: "Institution Profile",
    description: "Configure institution information and contact details.",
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
    title: "Timezone",
    description: "Set the system timezone and date preferences.",
    href: "/admin/settings/timezone",
    icon: "🌐",
  },
  {
    key: "language",
    title: "Language",
    description: "Manage default language and localization.",
    href: "/admin/settings/language",
    icon: "🌍",
  },
  {
    key: "theme",
    title: "Theme",
    description: "Configure admin panel appearance preferences.",
    href: "/admin/settings/theme",
    icon: "🎨",
  },
  {
    key: "branding",
    title: "Branding",
    description: "Manage institution name, colors and identity.",
    href: "/admin/settings/branding",
    icon: "✨",
  },
  {
    key: "logo",
    title: "Logo",
    description: "Manage institution logos and favicon.",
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

export const settingsPages = {
  general: {
    section: "general",
    title: "General Settings",
    description: "Configure general system preferences.",
    fields: [
      {
        name: "systemName",
        label: "System Name",
        type: "text",
        value: "",
        placeholder: "For example: Education Management System",
      },
      {
        name: "supportEmail",
        label: "Support Email",
        type: "email",
        value: "",
        placeholder: "For example: support@example.com",
      },
      {
        name: "supportPhone",
        label: "Support Phone",
        type: "text",
        value: "",
        placeholder: "For example: +8801XXXXXXXXX",
      },
      {
        name: "maintenanceMode",
        label: "Maintenance Mode",
        type: "checkbox",
        value: false,
      },
      {
        name: "registrationEnabled",
        label: "Allow New Registrations",
        type: "checkbox",
        value: true,
      },
    ],
  },

  institution: {
    section: "institution",
    title: "Institution Profile",
    description: "Manage institution identity and contact information.",
    fields: [
      {
        name: "institutionName",
        label: "Institution Name",
        type: "text",
        value: "",
        placeholder: "For example: Example Education Institute",
      },
      {
        name: "shortName",
        label: "Short Name",
        type: "text",
        value: "",
        placeholder: "For example: EEI",
      },
      {
        name: "institutionEmail",
        label: "Official Email",
        type: "email",
        value: "",
        placeholder: "For example: info@example.com",
      },
      {
        name: "phone",
        label: "Phone Number",
        type: "text",
        value: "",
        placeholder: "For example: +8801XXXXXXXXX",
      },
      {
        name: "address",
        label: "Address",
        type: "textarea",
        value: "",
        placeholder: "For example: Dhaka, Bangladesh",
      },
      {
        name: "website",
        label: "Website",
        type: "text",
        value: "",
        placeholder: "For example: https://example.com",
      },
    ],
  },

  timezone: {
    section: "timezone",
    title: "Timezone Settings",
    description: "Configure system timezone and date format.",
    fields: [
      {
        name: "timezone",
        label: "System Timezone",
        type: "select",
        value: "Asia/Dhaka",
        options: [
          { label: "Bangladesh (Asia/Dhaka)", value: "Asia/Dhaka" },
          { label: "India (Asia/Kolkata)", value: "Asia/Kolkata" },
          { label: "UTC", value: "UTC" },
          { label: "London (Europe/London)", value: "Europe/London" },
          { label: "New York (America/New_York)", value: "America/New_York" },
        ],
      },
      {
        name: "dateFormat",
        label: "Date Format",
        type: "select",
        value: "DD/MM/YYYY",
        options: [
          { label: "DD/MM/YYYY", value: "DD/MM/YYYY" },
          { label: "MM/DD/YYYY", value: "MM/DD/YYYY" },
          { label: "YYYY-MM-DD", value: "YYYY-MM-DD" },
        ],
      },
      {
        name: "timeFormat",
        label: "Time Format",
        type: "select",
        value: "12",
        options: [
          { label: "12 Hour", value: "12" },
          { label: "24 Hour", value: "24" },
        ],
      },
    ],
  },

  language: {
    section: "language",
    title: "Language Settings",
    description: "Configure application language preferences.",
    fields: [
      {
        name: "defaultLanguage",
        label: "Default Language",
        type: "select",
        value: "en",
        options: [
          { label: "English", value: "en" },
          { label: "বাংলা", value: "bn" },
          { label: "Arabic", value: "ar" },
        ],
      },
      {
        name: "allowLanguageSwitch",
        label: "Allow Users to Change Language",
        type: "checkbox",
        value: true,
      },
    ],
  },

  theme: {
    section: "theme",
    title: "Theme Settings",
    description: "Configure the default application appearance.",
    fields: [
      {
        name: "defaultTheme",
        label: "Default Theme",
        type: "select",
        value: "light",
        options: [
          { label: "Light", value: "light" },
          { label: "Dark", value: "dark" },
          { label: "System", value: "system" },
        ],
      },
      {
        name: "allowThemeSwitch",
        label: "Allow Users to Change Theme",
        type: "checkbox",
        value: true,
      },
      {
        name: "primaryColor",
        label: "Primary Color",
        type: "color",
        value: "#2563eb",
      },
    ],
  },

  branding: {
    section: "branding",
    title: "Branding Settings",
    description: "Manage institution branding and identity.",
    fields: [
      {
        name: "brandName",
        label: "Brand Name",
        type: "text",
        value: "",
        placeholder: "For example: Education Management System",
      },
      {
        name: "tagline",
        label: "Tagline",
        type: "text",
        value: "",
        placeholder: "For example: Empowering Education Through Technology",
      },
      {
        name: "primaryColor",
        label: "Primary Brand Color",
        type: "color",
        value: "#2563eb",
      },
      {
        name: "secondaryColor",
        label: "Secondary Brand Color",
        type: "color",
        value: "#0f172a",
      },
    ],
  },

  logo: {
    section: "logo",
    title: "Logo Settings",
    description: "Upload and manage institution visual assets.",
    fields: [
      {
        name: "logo",
        label: "Institution Logo",
        type: "file",
        value: "",
      },
      {
        name: "darkLogo",
        label: "Dark Mode Logo",
        type: "file",
        value: "",
      },
      {
        name: "favicon",
        label: "Favicon",
        type: "file",
        value: "",
      },
    ],
  },

};
