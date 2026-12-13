// The real queues and file columns this system has. Adding a new queue or a new table of uploads
// means adding one line here.

// Each queue is a table some background job works through. "waiting" is work that is due now,
// "later" is work kept for its time.
export type Queue = {
  key: string; label: string; about: string; table: string; job: string;
  waiting: string; later?: string; failed: string; since: string; failedAt: string; reason: string;
};

export const QUEUES: Queue[] = [
  {
    key: "messages", label: "Notification Center messages", about: "Each message to each person, over each channel.", table: "ntf_deliveries", job: "messages",
    waiting: "status = 'PENDING' AND due_at <= NOW()", later: "status = 'PENDING' AND due_at > NOW()",
    failed: "status = 'FAILED'", since: "due_at", failedAt: "due_at", reason: "note",
  },
  {
    key: "account-email", label: "Absence emails to guardians", about: "A guardian is emailed when a student is marked absent.", table: "erp_user_notifications", job: "absence-emails",
    waiting: "email_status IN ('PENDING', 'SENDING') AND (email_due_at IS NULL OR email_due_at <= NOW())", later: "email_status = 'PENDING' AND email_due_at > NOW()",
    failed: "email_status = 'FAILED'", since: "COALESCE(email_due_at, updated_at)", failedAt: "updated_at", reason: "email_error",
  },
  {
    key: "hostel-messages", label: "Hostel emails and messages", about: "Invoices, reminders and receipts of the hostel.", table: "hostel_notifications", job: "hostel-notification-delivery",
    waiting: "status = 'Pending' AND next_attempt_at <= NOW()", later: "status = 'Pending' AND next_attempt_at > NOW()",
    failed: "status = 'Failed'", since: "next_attempt_at", failedAt: "created_at", reason: "last_error",
  },
  {
    key: "application-notices", label: "Emails to signers of applications", about: "A signer is told that an application waits for them.", table: "app_steps", job: "application-notices",
    waiting: "status = 'PENDING' AND notified_at IS NULL", failed: "FALSE", since: "COALESCE(requested_at, created_at)", failedAt: "created_at", reason: "''",
  },
  {
    key: "workflow-events", label: "Automation rules to check", about: "Each thing that happens to a request is checked once against the institution's automation rules.", table: "app_events", job: "workflows",
    waiting: "rules_at IS NULL", failed: "FALSE", since: "created_at", failedAt: "created_at", reason: "''",
  },
  {
    key: "assistant-documents", label: "Documents for the assistant", about: "Uploaded documents waiting to be read into the assistant's knowledge.", table: "ai_documents", job: "assistant",
    waiting: "status IN ('QUEUED', 'PROCESSING') AND next_attempt_at <= NOW()", later: "status = 'QUEUED' AND next_attempt_at > NOW()",
    failed: "status = 'FAILED'", since: "next_attempt_at", failedAt: "created_at", reason: "error",
  },
  {
    key: "assistant-questions", label: "Questions forwarded to a person", about: "Questions the assistant could not answer, on their way to a responsible person.", table: "ai_escalations", job: "assistant",
    waiting: "status = 'SENDING'", failed: "status = 'FAILED'", since: "COALESCE(next_attempt_at, updated_at)", failedAt: "updated_at", reason: "last_error",
  },
  {
    key: "classroom-items", label: "Lessons for the classroom AI", about: "Lessons to be read by the AI, and summaries to be written.", table: "cls_items", job: "classroom-ai",
    waiting: "(ai_status = 'PENDING' OR summary_status = 'PENDING') AND ai_next_try_at <= NOW()", later: "(ai_status = 'PENDING' OR summary_status = 'PENDING') AND ai_next_try_at > NOW()",
    failed: "(ai_status = 'FAILED' OR summary_status = 'FAILED')", since: "updated_at", failedAt: "updated_at", reason: "ai_error",
  },
  {
    key: "classroom-questions", label: "Students' questions to the AI", about: "Questions students asked about their lessons.", table: "cls_ai_questions", job: "classroom-ai",
    waiting: "status = 'PENDING' AND next_try_at <= NOW()", later: "status = 'PENDING' AND next_try_at > NOW()",
    failed: "status = 'FAILED'", since: "created_at", failedAt: "created_at", reason: "error",
  },
  {
    key: "assignment-ai", label: "AI work for assignments", about: "Quiz questions, marks and similarity checks the AI prepares.", table: "lms_ai_jobs", job: "lms",
    waiting: "status = 'PENDING' AND next_try_at <= NOW()", later: "status = 'PENDING' AND next_try_at > NOW()",
    failed: "status = 'FAILED'", since: "created_at", failedAt: "COALESCE(finished_at, created_at)", reason: "error",
  },
];

// CERIMS keeps uploaded files inside the database, so these are the columns that hold them.
export const FILES: { key: string; label: string; table: string; column: string; institution: string; join?: string }[] = [
  { key: "library", label: "Library files and e-books", table: "lib_files", column: "content", institution: "f.institution_id" },
  { key: "book-images", label: "Library book images", table: "lib_book_images", column: "content", institution: "f.institution_id" },
  { key: "students", label: "Students' documents", table: "student_documents", column: "content", institution: "f.institution_id" },
  { key: "portfolio", label: "Portfolio evidence", table: "student_portfolio_evidence", column: "content", institution: "i.created_institution_id", join: "LEFT JOIN student_identities i ON i.id = f.identity_id" },
  { key: "classroom", label: "Classroom lessons", table: "cls_items", column: "content", institution: "f.institution_id" },
  { key: "assignments", label: "Assignment files", table: "lms_assignments", column: "content", institution: "f.institution_id" },
  {
    key: "submissions", label: "Submitted assignments", table: "lms_submission_files", column: "content", institution: "a.institution_id",
    join: "JOIN lms_submissions s ON s.id = f.submission_id JOIN lms_assignments a ON a.id = s.assignment_id",
  },
  { key: "research", label: "Research papers", table: "research_files", column: "content", institution: "f.institution_id" },
  { key: "assistant", label: "The assistant's documents", table: "ai_documents", column: "content", institution: "f.institution_id" },
  { key: "documents", label: "Documents and their versions", table: "doc_versions", column: "content", institution: "f.institution_id" },
  { key: "cvs", label: "CVs of job candidates", table: "hr_candidates", column: "cv", institution: "v.institution_id", join: "JOIN hr_vacancies v ON v.id = f.vacancy_id" },
  { key: "workflow", label: "Attachments of workflow requests", table: "wf_requests", column: "document", institution: "f.institution_id" },
  { key: "hostel", label: "Hostel documents", table: "hostel_documents", column: "content", institution: "f.institution_id" },
  { key: "hostel-visitors", label: "Hostel visitors' documents", table: "hostel_visitor_documents", column: "content", institution: "f.institution_id" },
  { key: "meals", label: "Hostel meal images", table: "hostel_meals", column: "image", institution: "f.institution_id" },
];
