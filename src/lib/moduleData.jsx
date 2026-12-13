// src/data/modules.js

export const sidebarModules = [
  {
    id: "platform",
    title: "Platform (Super Admin)",
    isMainModule: true,
    icon: "🌐",
    requiresRole: ["SUPER_ADMIN"],
    subMenus: [
      { title: "Institutions, Requests & Prices", href: "/admin/platform" },
    ],
  },
  {
    id: 1,
    title: "1. System Configuration",
    moduleId: "system",
    isMainModule: true, // এটি লাল রঙে দেখাবে
    icon: "⚙️",
    subMenus: [
      {
        title: "(i) Dynamic Form Builder",
        href: "/admin/system/form-builder",
        notes: ["Drag & Drop Form Builder", "Text, Number, Email, Password", "Select, Multi Select", "Radio, Checkbox", "Date Picker", "File Upload", "Signature", "Rich Text Editor", "Conditional Field", "Required Validation", "Permanent Form", "Temporary Form", "Admission Form", "Survey Form", "Feedback Form", "Certificate Request Form"]
      },
      {
        title: "(ii) Dynamic Role & Permission Management",
        href: "/admin/system/role-permission",
        notes: ["Unlimited Role Create", "Role Hierarchy", "Permission Matrix", "Module-wise Access", "Page-wise Access", "API Permission", "Field-level Permission", "Data Ownership", "Approval Permission", "Custom Dashboard Permission"]
      },
      {
        title: "Users & Accounts",
        href: "/admin/system/users",
        requires: "system.manage_users",
      },
      {
        title: "Feature Builder",
        href: "/admin/system/features",
        requires: "system.manage_features",
      },
      {
        title: "(iii) Dynamic Table Builder",
        href: "/admin/system/table-builder",
        notes: ["Create Unlimited Table", "Add Column", "Remove Column", "Column Type", "Primary Key", "Foreign Key", "Relation", "Validation", "Searchable", "Sortable", "Filterable", "Exportable", "Visible Column", "Hidden Column", "Auto CRUD Generate"]
      },
      {
        title: "(iv) Academic Grading Configuration",
        href: "/admin/system/grading-config",
        notes: ["Letter Grade", "GPA Scale", "CGPA Formula", "Marks Range", "Pass Marks", "Retake Policy", "Improvement Policy", "Credit Hour", "Semester Credit", "Custom Grading System"]
      }
    ]
  },
  {
    id: 2,
    title: "2. Institution Configuration",
    moduleId: "institution",
    isMainModule: true,
    icon: "🏛️",
    subMenus: [
      {
        title: "Institution Profile",
        href: "/admin/institution/profile",
        notes: ["Division, district, upazila", "Urban / rural / remote", "EIIN, ownership, levels", "Classrooms, labs, computers", "Electricity, internet, water", "Live student & teacher figures", "Saved versions"]
      },
      {
        title: "Reporting Authorities",
        href: "/admin/institution/authorities",
        notes: ["Requests from education offices", "Accept, decline or end", "Choose what is shared"]
      },
      {
        title: "Academic Structure",
        href: "/admin/institution/academic",
      },
      {
        title: "Campuses",
        href: "/admin/institution/academic?tab=campuses",
        notes: ["Several campuses, one main", "Address, phone, person in charge", "Place on the map", "Departments and sections at each"]
      },
      {
        title: "Faculties",
        href: "/admin/institution/academic?tab=faculties",
        notes: ["Any faculty, with its dean", "Its departments, programs, teachers and students"]
      },
      {
        title: "Departments",
        href: "/admin/institution/academic?tab=departments",
        notes: ["Code and name", "Faculty and campus", "Programs, teachers, students"]
      },
      {
        title: "Batches & Sections",
        href: "/admin/institution/academic?tab=sections",
        notes: ["Session and term", "Section, shift and campus", "Capacity and class teacher"]
      },
      {
        title: "Courses",
        href: "/admin/institution/academic?tab=courses",
        notes: ["Code, credits and type", "Course to pass first", "What students learn"]
      }
    ]
  },
  {
    id: 3,
    title: "3. Student Management",
    moduleId: "student",
    isMainModule: true,
    icon: "🎓",
    subMenus: [
      {
        title: "Student Information",
        href: "/admin/student/information",
        notes: ["Admission", "Registration", "Profile", "Guardian", "Documents", "Medical", "Attendance", "Academic Record", "Discipline", "Transfer", "Promotion", "Graduation"]
      },
      {
        title: "Admission",
        href: "/admin/student/admission",
        notes: ["Admission form", "Duplicate check", "Parents", "Documents", "Permanent Student ID"]
      },
      {
        title: "Admission Form Setup",
        href: "/admin/student/admission-form",
        notes: ["Required / optional fields", "Institution's own fields"]
      },
      {
        title: "Transfers",
        href: "/admin/student/transfer",
        notes: ["Admit by transfer", "Transfer code", "Access requests", "Transfer certificate"]
      },
      {
        title: "Promotion",
        href: "/admin/student/promotion",
        notes: ["Promotion rules", "Promoted / on condition / detained", "Graduation", "Class history"]
      },
      {
        title: "Student ID Cards",
        href: "/admin/student/id-management",
        requires: "student.manage_cards",
        notes: ["Card design", "Make and print for a section", "QR code anyone can check", "Barcode, RFID and NFC at the library desk", "Lost and replaced cards"]
      },
      {
        title: "Student Analytics",
        href: "/admin/student/analytics",
        notes: ["Attendance by week and month", "CGPA and GPA term by term", "Risk and weak topics", "Teachers see their own students"]
      }
    ]
  },

   // ==========================================
  // NEW ADDED: GUARDIAN MANAGEMENT MODULE
  // ==========================================
  {
    id: "3.5", // Used 3.5 to keep it logically between Student and Teacher
    title: "3.5 Guardian Management",
    moduleId: "guardian",
    isMainModule: true, 
    icon: "👨‍👩‍👧‍👦",
    subMenus: [
      {
        title: "Guardian Profiles",
        href: "/admin/guardian/profiles",
        notes: ["Every guardian, with or without an account", "Contact details", "Children", "Portal activity"]
      },
      {
        title: "Student-Guardian Mapping",
        href: "/admin/guardian/mapping",
        notes: ["Link multiple students", "Primary & emergency contact", "Pickup permission"]
      },
      {
        title: "Guardian Portal Access",
        href: "/admin/guardian/portal-access",
        notes: ["Create accounts", "Send sign-in details", "Turn accounts off or on", "Never signed in"]
      },
      {
        title: "Guardian Communication",
        href: "/admin/guardian/communication",
        notes: ["Messages (portal & email)", "Meeting scheduling & answers", "Complaint box"]
      }
    ]
  },
  {
    id: 4,
    title: "4. Teacher Management",
    moduleId: "teacher",
    isMainModule: true,
    icon: "👨‍🏫",
    subMenus: [
      {
        title: "Teacher Profile",
        href: "/admin/teacher/profile",
        notes: ["Department", "Designation", "Qualification", "Research", "Publication", "Office Hour", "Salary Grade", "Leave"]
      },
      {
        title: "Teacher Workload",
        href: "/admin/teacher/workload",
        requires: "teacher.view_workload",
        notes: ["Classes, credits and hours a week", "Exam duty and papers to mark", "Leave", "Limits"]
      },
      {
        title: "Teacher Evaluation",
        href: "/admin/teacher/evaluation",
        requires: "teacher.manage_feedback",
        notes: ["Students' feedback without names", "Share it with the teachers", "Reviews by a head are in HR"]
      },
      {
        title: "My Work and Feedback",
        href: "/admin/teacher/mine",
        notes: ["A teacher's own week, marking and duty", "What their students said"]
      }
    ]
  },
  {
    id: 5,
    title: "5. Attendance Module",
    moduleId: "attendance",
    isMainModule: true,
    icon: "📋",
    subMenus: [
      {
        title: "Attendance Features",
        href: "/admin/attendance/features",
        notes: ["Manual Attendance", "QR Attendance", "RFID", "Biometric", "Face Recognition", "GPS Attendance", "Attendance Report", "Attendance Prediction"]
      },
      { title: "Academic Calendar", href: "/admin/attendance/calendar", notes: ["Holidays", "Exam periods", "Events", "Weekly off days"] }
    ]
  },
  {
    id: 6,
    title: "6. Examination Module",
    moduleId: "examination",
    isMainModule: true,
    icon: "📝",
    subMenus: [
      {
        title: "Examination Features",
        href: "/admin/examination",
        notes: ["Exam timetable", "Seat plan & invigilators", "Marks entry", "Results", "Tabulation sheet", "Transcripts", "Retakes", "Improvements", "Expected grades"]
      }
    ]
  },
  {
    id: 7,
    title: "7. Assignment & LMS",
    moduleId: "lms",
    isMainModule: true,
    icon: "📖",
    subMenus: [
      {
        title: "LMS Features",
        href: "/admin/lms",
        notes: ["Assignments: files, photos, typed or paper", "Late rules & extra time", "Rubric marking", "Question bank (MCQ, true/false, short)", "Timed quizzes, auto-marked", "Gradebook → exam marks", "AI questions & feedback drafts", "Similarity check", "Coding tasks (planned)"]
      }
    ]
  },
  {
    id: 8,
    title: "8. Digital Classroom & Learning Hub",
    moduleId: "classroom",
    isMainModule: true,
    icon: "💻",
    subMenus: [
      {
        title: "Classroom Features",
        href: "/admin/classroom",
        notes: ["Units & lessons (video, file, link, reading)", "Publish & schedule", "Section sharing", "Student progress & at-risk", "Discussion & Q/A", "AI helper from class materials", "AI practice questions & summaries", "Class analytics"]
      },
      { title: "Class Routine", href: "/admin/classroom/routine", notes: ["Weekly timetable", "Teacher clash check", "Rooms"] },
      { title: "Guardian Messages", href: "/admin/classroom/messages", notes: ["Live chat with guardians", "Seen & typing", "Only your students"] },
      { title: "My Work and Feedback", href: "/admin/teacher/mine", notes: ["For teachers: your week", "Papers to mark", "What students answered"] }
    ]
  },
  {
    id: 9,
    title: "9. Library Management",
    moduleId: "library",
    isMainModule: true,
    icon: "📚",
    subMenus: [
      { title: "Library Overview", href: "/admin/library", notes: ["Today's numbers", "Rules", "Reminders"] },
      { title: "Circulation Desk", href: "/admin/library/desk", notes: ["Scan to lend", "Scan to return", "Reader card"] },
      { title: "Catalogue", href: "/admin/library/books", notes: ["Book", "Copies", "Accession no.", "Import", "ISBN lookup"] },
      { title: "Shelves & Lockers", href: "/admin/library/locations", notes: ["Room", "Shelf", "Locker", "What is where"] },
      { title: "Loans", href: "/admin/library/transactions", notes: ["Borrow", "Return", "Renew", "Damaged", "Lost"] },
      { title: "Reservations", href: "/admin/library/holds", notes: ["Queue", "Ready to collect"] },
      { title: "Fines", href: "/admin/library/fines", notes: ["Fine", "Waive", "Fee account"] },
      { title: "E-books", href: "/admin/library/ebooks", notes: ["E-book", "Upload", "Licensed lending"] },
      { title: "Digital Repository", href: "/admin/library/repository", notes: ["Theses", "Papers", "Review", "Open access", "OAI-PMH"] },
      { title: "All Institutions", href: "/admin/library/platform", notes: ["Public e-books", "Shared catalogues", "My shelf", "Ratings"] },
      { title: "Reviews", href: "/admin/library/reviews", notes: ["Ratings", "Reviews", "Hide"] },
      { title: "QR & RFID", href: "/admin/library/qr-rfid", notes: ["QR", "RFID", "Labels", "Cards", "Gate"] },
      { title: "Stock Check", href: "/admin/library/stock", notes: ["Shelf scan", "Missing"] },
      { title: "Reports", href: "/admin/library/reports", notes: ["Circulation", "Readers", "Buy more"] },
      { title: "My Library", href: "/admin/library/my", notes: ["My loans", "Reserve", "Card"] }
    ]
  },
  {
    id: 10,
    title: "10. Finance & Billing",
    moduleId: "finance",
    isMainModule: true,
    icon: "💰",
    subMenus: [
      {
        title: "Finance Features",
        href: "/admin/finance",
        notes: ["Tuition Fee", "Semester Fee", "Transport", "Hostel", "Fine", "Scholarship", "Discount", "Refund", "Invoice", "Receipt", "Payment Gateway"]
      }
    ]
  },
  {
    id: 11,
    title: "11. Scholarship Management",
    moduleId: "scholarship",
    isMainModule: true,
    icon: "🏅",
    subMenus: [
      {
        title: "Overview",
        href: "/admin/scholarship",
        notes: ["Open now, waiting, given", "Waivers and payments"]
      },
      { title: "Scholarships Offered", href: "/admin/scholarship/programs", notes: ["Merit, need, government, NGO, sponsored", "Places, dates and rules"] },
      { title: "Who Qualifies", href: "/admin/scholarship/eligibility", notes: ["CGPA, attendance, income", "Best results first"] },
      { title: "Applications", href: "/admin/scholarship/applications", notes: ["From the portal", "Decided by the committee"] },
      { title: "Awards & Payments", href: "/admin/scholarship/disbursements", notes: ["Running waivers on new fees", "Stipends paid"] },
      { title: "Sponsors", href: "/admin/scholarship/sponsors", notes: ["Money received, used and left"] }
    ]
  },
  {
    id: 12,
    title: "12. Application Management",
    moduleId: "application",
    isMainModule: true,
    icon: "📄",
    subMenus: [
      {
        title: "Applications & Signatures",
        href: "/admin/application",
        notes: ["Waiting for my signature", "My applications", "Signature flows"]
      },
      {
        title: "Leave Applications",
        href: "/admin/application/leave",
        notes: ["Student leave", "Staff & teacher leave", "AI Assistant responsible person leave"]
      },
      { title: "Transcript Requests", href: "/admin/application/transcript", notes: ["Applied in the student portal", "Signatures, decision, issue"] },
      { title: "Certificate Requests", href: "/admin/application/certificate", notes: ["Character, studentship, completion"] },
      { title: "ID Card Requests", href: "/admin/application/id-card", notes: ["New, lost, damaged"] },
      { title: "Hostel Seat Applications", href: "/admin/application/hostel", notes: ["Decided by the hostel"] },
      { title: "Scholarship Applications", href: "/admin/application/scholarship", notes: ["With supporting documents"] },
      { title: "Grievances & Objections", href: "/admin/application/objection", notes: ["Grievance cell"] }
    ]
  },
  {
    id: 13,
    title: "13. Objection Management",
    moduleId: "objection",
    isMainModule: true,
    icon: "⚠️",
    subMenus: [
      { title: "Overview", href: "/admin/objection", notes: ["Open and overdue by kind", "Due first", "Response times"] },
      { title: "Result Challenges", href: "/admin/objection/result-challenge", notes: ["Released marks, within 30 days", "Mark then and now"] },
      { title: "Attendance Challenges", href: "/admin/objection/attendance-challenge", notes: ["Correct the register from the case"] },
      { title: "Payment Issues", href: "/admin/objection/payment-issue", notes: ["Transaction ID looked up in the books"] },
      { title: "Complaints", href: "/admin/objection/complaint", notes: ["From guardians and students", "Reply", "Assign", "Resolve"] },
      { title: "Appeals", href: "/admin/objection/appeal", notes: ["Once, within 30 days", "Decided by someone else"] },
      { title: "Resolution Centre", href: "/admin/objection/resolution", notes: ["Every open case by due date"] },
      { title: "AI Voice Notices", href: "/admin/objection/ai-notices", notes: ["Cases opened during voice calls"] }
    ]
  },
  {
    id: 14,
    title: "14. Voting Management",
    moduleId: "voting",
    isMainModule: true,
    icon: "🗳️",
    subMenus: [
      {
        title: "Overview",
        href: "/admin/voting",
        notes: ["Open now", "Turnout", "Your own votes"]
      },
      { title: "Student Elections", href: "/admin/voting/student-election", notes: ["Posts and candidates", "Voter list", "Secret papers"] },
      { title: "Teacher Elections", href: "/admin/voting/teacher-election", notes: ["Committees and awards"] },
      { title: "Referendums", href: "/admin/voting/referendum", notes: ["Share and turnout needed"] },
      { title: "Surveys", href: "/admin/voting/survey", notes: ["Choose, rate or write", "Secret or with names"] },
      { title: "Secret Votes", href: "/admin/voting/anonymous-vote", notes: ["What secret means"] },
      { title: "Results", href: "/admin/voting/result-analytics", notes: ["Count", "Publish to voters", "Print"] }
    ]
  },
  {
    id: 15,
    title: "15. Research Management",
    moduleId: "research",
    isMainModule: true,
    icon: "🔬",
    subMenus: [
      { title: "Research Papers", href: "/admin/research", notes: ["Submit", "Read", "Public link", "My public page"] },
      { title: "Moderation", href: "/admin/research/moderation", notes: ["Hide", "Delete"] },
      { title: "Access", href: "/admin/research/access", notes: ["May post", "May read", "Block"] }
    ]
  },
  {
    id: 16,
    title: "16. HR Management",
    moduleId: "hr",
    isMainModule: true,
    icon: "🧑‍💼",
    subMenus: [
      {
        title: "HR Features",
        href: "/admin/hr",
        notes: ["Employee", "Payroll", "Leave"]
      },
      { title: "Staff Attendance", href: "/admin/hr/attendance", notes: ["Day register", "Month sheet"] },
      { title: "Performance Reviews", href: "/admin/hr/performance" },
      { title: "Promotions & Pay Rises", href: "/admin/hr/promotion" },
      { title: "Recruitment", href: "/admin/hr/recruitment", notes: ["Vacancies", "Public careers page", "Hiring"] }
    ]
  },
  {
    id: 17,
    title: "17. Hostel Management",
    moduleId: "hostel",
    isMainModule: true,
    icon: "🏨",
    subMenus: [
      {
        title: "Hostel Features",
        href: "/admin/hostel",
        notes: ["Room", "Seat", "Allocation", "Maintenance", "Meal", "Visitor", "Fee", "Reports", "Audit Log"]
      },
      {
        title: "Due Rent",
        href: "/admin/hostel/due-rent",
        permission: "view_due_rent",
        badge: "dueRent"
      },
      {
        title: "Rent Invoices",
        href: "/admin/hostel/invoices",
        permission: "manage_payments"
      },
      {
        title: "Rent Settings",
        href: "/admin/hostel/rent-settings",
        permission: "configure_rent"
      },
      {
        title: "Rent Notifications",
        href: "/admin/hostel/notifications",
        permission: "send_reminders"
      }
    ]
  },
  {
    id: 18,
    title: "18. Transport Management",
    moduleId: "transport",
    isMainModule: true,
    icon: "🚌",
    subMenus: [
      {
        title: "Transport Features",
        href: "/admin/transport",
        notes: ["On the road now", "Papers that end soon"]
      },
      { title: "Buses on the Road", href: "/admin/transport/tracking", notes: ["Where each bus is", "Who got on"] },
      { title: "Bus Passes", href: "/admin/transport/passes", notes: ["Requests", "QR code", "Fee"] },
      { title: "Routes", href: "/admin/transport/routes", notes: ["Stops and times", "Fares"] },
      { title: "Buses", href: "/admin/transport/buses" },
      { title: "Drivers", href: "/admin/transport/drivers" },
      { title: "GPS Devices", href: "/admin/transport/gps" },
      { title: "Drive", href: "/admin/transport/drive", notes: ["For drivers: start a trip, scan passes"] }
    ]
  },
  {
    id: 19,
    title: "19. Inventory Management",
    moduleId: "inventory",
    isMainModule: true,
    icon: "📦",
    subMenus: [
      {
        title: "Inventory Features",
        href: "/admin/inventory",
        notes: ["Items & Stock", "Stock Ledger", "Requisitions", "Kitchen & Consumption", "Room Inventory", "Purchases", "Batches & Expiry", "Transfers", "Assets", "Stores", "Barcode", "Reports", "Setup"]
      }
    ]
  },
  {
    id: 20,
    title: "20. Notice Management",
    moduleId: "notice",
    isMainModule: true,
    icon: "📢",
    subMenus: [
      {
        title: "Notice Features",
        href: "/admin/notice",
        notes: ["Notice", "Announcement", "Popup", "SMS", "Email", "Push Notification"]
      }
    ]
  },
  {
    id: 21,
    title: "21. Certificate Management",
    moduleId: "certificate",
    isMainModule: true,
    icon: "📜",
    subMenus: [
      {
        title: "Certificate Features",
        href: "/admin/certificate",
        notes: ["Templates with a live preview", "Make for a whole section, or from an approved request", "Signatories sign with their own account", "QR code and public check", "Revoke a certificate"]
      }
    ]
  },
  {
    id: 22,
    title: "22. Document Management",
    moduleId: "document",
    isMainModule: true,
    icon: "📁",
    subMenus: [
      {
        title: "Document Features",
        href: "/admin/document",
        notes: ["Student and teacher documents", "Department and office files", "Every version kept", "Share with the student or teacher", "Expiry dates", "Archive"]
      }
    ]
  },
  {
    id: 23,
    title: "23. AI Analytics Engine",
    moduleId: "ai-analytics",
    isMainModule: true,
    icon: "🧠",
    subMenus: [
      {
        title: "Overview",
        href: "/admin/ai-analytics",
        notes: ["What to do next"]
      },
      { title: "Early Warning", href: "/admin/ai-analytics/risk-score", notes: ["Students slipping away", "Reasons"] },
      { title: "Attendance Ahead", href: "/admin/ai-analytics/attendance-prediction", notes: ["Next class days", "Who misses the line"] },
      { title: "Results Ahead", href: "/admin/ai-analytics/grade-prediction", notes: ["Expected result", "Range"] },
      { title: "Learning Gaps", href: "/admin/ai-analytics/learning-gap", notes: ["Weak topics", "Who needs help"] },
      { title: "What to Do Next", href: "/admin/ai-analytics/recommendation", notes: ["Advice", "Its rules"] },
      { title: "Ask a Question", href: "/admin/ai-analytics/natural-language-query", notes: ["Bangla or English"] },
      { title: "Teachers", href: "/admin/ai-analytics/teacher-analytics", notes: ["Load", "Results"] },
      { title: "Departments", href: "/admin/ai-analytics/department-analytics", notes: ["Side by side"] },
      { title: "Whole Institution", href: "/admin/ai-analytics/university-analytics", notes: ["Months", "Years"] }
    ]
  },
  {
    id: 24,
    title: "24. Reports & BI Dashboard",
    moduleId: "reports",
    isMainModule: true,
    icon: "📈",
    subMenus: [
      {
        title: "Dashboard",
        href: "/admin/reports",
        notes: ["Charts", "Kept reports"]
      },
      { title: "Student Reports", href: "/admin/reports/student-report", notes: ["Lists", "Results"] },
      { title: "Teacher Reports", href: "/admin/reports/teacher-report", notes: ["Classes", "Attendance in class"] },
      { title: "Department Reports", href: "/admin/reports/department-report", notes: ["Side by side"] },
      { title: "Attendance Reports", href: "/admin/reports/attendance-report", notes: ["Section", "Month", "Student"] },
      { title: "Admission Reports", href: "/admin/reports/admission-report", notes: ["Month", "Year"] },
      { title: "Finance Reports", href: "/admin/reports/finance-report", notes: ["Received", "Unpaid", "Payroll"] },
      { title: "Make a Report", href: "/admin/reports/custom-report-builder", notes: ["Columns", "Groups", "Excel", "CSV", "PDF"] },
      { title: "Power BI", href: "/admin/reports/power-bi", notes: ["Data address"] }
    ]
  },
  {
    id: 25,
    title: "25. Notification Center",
    moduleId: "notification",
    isMainModule: true,
    icon: "🔔",
    subMenus: [
      {
        title: "Messages",
        href: "/admin/notification",
        notes: ["All channels", "What became of each"]
      },
      { title: "Write a Message", href: "/admin/notification/send", notes: ["Now", "Later", "Every week"] },
      { title: "Planned Messages", href: "/admin/notification/scheduled", notes: ["Stop", "Repeating"] },
      { title: "Automatic Alerts", href: "/admin/notification/ai-alert", notes: ["Attendance", "Work not handed in", "Early warning"] },
      { title: "Email", href: "/admin/notification/email", notes: ["State", "Test"] },
      { title: "SMS", href: "/admin/notification/sms", notes: ["State", "Test"] },
      { title: "Browser", href: "/admin/notification/push", notes: ["Phones and computers"] },
      { title: "Telegram", href: "/admin/notification/telegram", notes: ["Your own bot"] },
      { title: "WhatsApp", href: "/admin/notification/whatsapp", notes: ["WhatsApp Business"] },
      { title: "Callers to Ring Back", href: "/admin/voice-ai/routing/callbacks", notes: ["From the voice assistant"] }
    ]
  },
  {
    id: 26,
    title: "26. API & Integration",
    moduleId: "api",
    isMainModule: true,
    icon: "🔗",
    subMenus: [
      {
        title: "Connections",
        href: "/admin/api",
        notes: ["What CERIMS is connected to", "What went through in 30 days"]
      },
      { title: "Online Payment (bKash)", href: "/admin/api/payment-gateway", notes: ["bKash set-up", "Payments"] },
      { title: "Email & SMS", href: "/admin/api/messages", notes: ["Sent", "Failed"] },
      { title: "REST API", href: "/admin/api/rest-api", notes: ["Addresses", "Requests"] }
    ]
  },
  {
    id: 27,
    title: "27. Security Center",
    moduleId: "settings",
    isMainModule: true,
    icon: "🔒",
    subMenus: [
      {
        title: "Security Overview",
        href: "/admin/settings/security",
        notes: ["What needs a look", "Account checks", "Server checks"]
      },
      { title: "Accounts", href: "/admin/settings/security?tab=people", notes: ["Two-step sign-in", "Locked accounts", "Sign out everywhere"] },
      { title: "Sign-ins", href: "/admin/settings/security?tab=sign-ins", notes: ["Device", "IP address", "Failed tries"] },
      { title: "Activity Log", href: "/admin/settings/security?tab=activity", notes: ["Who did what"] },
      { title: "My Account", href: "/admin/account", notes: ["Where I get messages", "My two-step sign-in", "Recovery codes"] }
    ]
  },
  {
    id: 28,
    title: "28. System Monitoring",
    moduleId: "monitoring",
    isMainModule: true,
    icon: "👇",
    subMenus: [
      { title: "Overview", href: "/admin/monitoring", notes: ["Services", "Incidents", "What needs a look"] },
      { title: "Server Health", href: "/admin/monitoring/server-health", notes: ["Processor", "Memory", "Disk"] },
      { title: "Database Health", href: "/admin/monitoring/database-health", notes: ["Connections", "Size", "Largest tables"] },
      { title: "Backups", href: "/admin/monitoring/backups", notes: ["Daily backup", "Last good copy", "Back up now"] },
      { title: "Queues", href: "/admin/monitoring/queue", notes: ["Emails", "Documents", "AI work"] },
      { title: "Background Jobs", href: "/admin/monitoring/cron-jobs", notes: ["Cron Job", "Last run", "Failures"] },
      { title: "Storage", href: "/admin/monitoring/storage", notes: ["Uploaded files", "Disk space"] },
      { title: "Cache", href: "/admin/monitoring/cache", notes: ["Database memory"] },
      { title: "API Monitoring", href: "/admin/monitoring/api-monitoring", notes: ["Requests", "Speed"] },
      { title: "Error Log", href: "/admin/monitoring/error-logs", notes: ["Failed requests", "Failed jobs"] }
    ]
  },
  {
    id: 29,
    title: "29. Dynamic Workflow Engine",
    moduleId: "workflow",
    isMainModule: true,
    icon: "⚡",
    subMenus: [
      { title: "Overview", href: "/admin/workflow", notes: ["What is waiting", "What is late", "Time to a decision"] },
      { title: "Approval Workflow", href: "/admin/workflow/approval-workflow", notes: ["Design your own"] },
      { title: "Admission Workflow", href: "/admin/workflow/admission-workflow", notes: ["Approval first"] },
      { title: "Leave Workflow", href: "/admin/workflow/leave-workflow", notes: ["Staff", "Students"] },
      { title: "Payment Workflow", href: "/admin/workflow/payment-workflow", notes: ["Waiver", "Cancel", "Reverse"] },
      { title: "Certificate Workflow", href: "/admin/workflow/certificate-workflow", notes: ["Certificate", "Transcript", "ID card"] },
      { title: "Automation Rules", href: "/admin/workflow/automation-rules", notes: ["When this, do that"] }
    ]
  },
  {
    id: 30,
    title: "30. Data Import / Export",
    moduleId: "import-export",
    isMainModule: true,
    icon: "🔄",
    subMenus: [
      {
        title: "Overview",
        href: "/admin/import-export",
        notes: ["Earlier files"]
      },
      { title: "Add from a File", href: "/admin/import-export/csv-import", notes: ["Excel", "CSV"] },
      { title: "Change Many Records", href: "/admin/import-export/bulk-update", notes: ["Sheet", "Student status"] },
      { title: "Assign Many at Once", href: "/admin/import-export/bulk-assignment", notes: ["Sections", "Classes"] },
      { title: "Delete Many Records", href: "/admin/import-export/bulk-delete", notes: ["Unused records"] }
    ]
  },
  {
    id: 31,
    title: "31. Settings",
    moduleId: "settings",
    isMainModule: true,
    icon: "🛠️",
    subMenus: [
      {
        title: "Subscription & Modules",
        href: "/admin/settings/subscription",
        requiresRole: ["ADMIN", "SUPER_ADMIN"],
      },
      {
        title: "All Settings",
        href: "/admin/settings",
        notes: ["Institution Profile", "Academic Calendar", "Timezone", "Language", "Theme", "Branding", "Logo", "SMTP", "SMS Gateway", "Payment Gateway", "Backup"]
      }
    ]
  },
  {
    id: 32,
    title: "32. AI Voice Call & Message Assistant",
    moduleId: "voice-ai",
    isMainModule: true,
    icon: "📞",
    subMenus: [
      {
        title: "🏠 Assistant Home",
        href: "/admin/voice-ai",
        notes: ["Answers from your own uploaded documents (PDF, Word, text) and admin-approved answers", "Live answers from CERIMS records: meals, menu, attendance, results, dues", "Unknown questions forwarded to the responsible person by SMS / email", "Admin reviews every answer before the AI learns it", "Read-only: it can never change a record"]
      },
      {
        title: "📊 Assistant Analytics",
        href: "/admin/voice-ai/assistant",
        requires: "voice-ai.view_analytics"
      },
      {
        title: "💬 Ask or Talk",
        href: "/admin/voice-ai/assistant/ask",
        notes: ["Type or talk with the microphone, in English or Bangla", "Questions forwarded to you appear here"]
      },
      {
        title: "📚 Knowledge Base",
        href: "/admin/voice-ai/assistant/knowledge",
        notes: ["Upload, replace and remove documents", "Approved answers"]
      },
      {
        title: "✅ Knowledge Review",
        href: "/admin/voice-ai/assistant/review",
        requires: "voice-ai.review_knowledge"
      },
      {
        title: "📨 Forwarded Questions",
        href: "/admin/voice-ai/assistant/escalations",
        requires: "voice-ai.manage_escalations"
      },
      {
        title: "👤 Responsible Persons",
        href: "/admin/voice-ai/assistant/setup",
        requires: "voice-ai.manage_escalations"
      },
      {
        title: "🎧 Voice Calls",
        href: "/admin/voice-ai/assistant/calls",
        requires: "voice-ai.view_analytics",
        notes: ["Website voice calls with transcripts", "Speech recognition and voice run on your own server"]
      },
      {
        title: "📲 Call-back Requests",
        href: "/admin/voice-ai/routing/callbacks",
        requires: "voice-ai.manage_callbacks",
        notes: ["Callers who asked the phone assistant for a person", "Ring them back and record each try"]
      },
      {
        title: "📞 Phone and Website Calls",
        href: "/admin/voice-ai/channels",
        requires: "voice-ai.view_analytics",
        notes: ["How people can talk to the assistant", "What is connected now"]
      }
    ]
  },
  {
    id: 33,
    title: "33. Regional & National Oversight",
    moduleId: "oversight",
    isMainModule: true,
    icon: "🏛️",
    forKinds: ["AUTHORITY"],
    subMenus: [
      {
        title: "Linked Institutions",
        href: "/admin/oversight",
        notes: ["Dashboard: totals by area, urban vs rural", "Smart Resource Allocator (MCDA: SAW / TOPSIS)", "Teacher-need forecast", "Institutions in your area", "Ask to link (they decide)", "What each one shares", "Totals only, never a person"]
      }
    ]
  }
];
