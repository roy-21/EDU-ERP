-- =========================================================================
-- CERIMS Database Schema (PostgreSQL 16)
-- Production Multi-Tenant Institutional Management System
-- =========================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Tenants / Institutions
CREATE TABLE IF NOT EXISTS institutions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(50) DEFAULT 'University',
    domain VARCHAR(255),
    currency VARCHAR(10) DEFAULT 'BDT',
    status VARCHAR(20) DEFAULT 'ACTIVE',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 2. Users & Credentials
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    username VARCHAR(100) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(30),
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(50) NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    must_change_password BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uk_user_inst_username UNIQUE (institution_id, username)
);

-- 3. Dynamic Roles & Permissions
CREATE TABLE IF NOT EXISTS dynamic_roles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    portal_type VARCHAR(50) DEFAULT 'STAFF',
    is_system BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uk_role_inst_name UNIQUE (institution_id, name)
);

CREATE TABLE IF NOT EXISTS role_permissions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    role_id UUID NOT NULL REFERENCES dynamic_roles(id) ON DELETE CASCADE,
    module_id VARCHAR(50) NOT NULL,
    can_create BOOLEAN DEFAULT FALSE,
    can_read BOOLEAN DEFAULT TRUE,
    can_update BOOLEAN DEFAULT FALSE,
    can_delete BOOLEAN DEFAULT FALSE,
    can_approve BOOLEAN DEFAULT FALSE
);

-- 4. Departments & Academic Hierarchy
CREATE TABLE IF NOT EXISTS departments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    name VARCHAR(255) NOT NULL,
    head_of_department VARCHAR(255),
    total_students INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS courses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    course_code VARCHAR(30) NOT NULL,
    title VARCHAR(255) NOT NULL,
    department VARCHAR(100) NOT NULL,
    credits NUMERIC(3, 1) DEFAULT 3.0,
    semester INT DEFAULT 1,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 5. Teachers & Academic Faculty
CREATE TABLE IF NOT EXISTS teachers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    teacher_id_number VARCHAR(50) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(30),
    department VARCHAR(100) NOT NULL,
    designation VARCHAR(100) NOT NULL,
    qualification VARCHAR(255),
    status VARCHAR(30) DEFAULT 'ACTIVE',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uk_teacher_id_inst UNIQUE (institution_id, teacher_id_number)
);

-- 6. Students
CREATE TABLE IF NOT EXISTS students (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    student_id_number VARCHAR(50) NOT NULL,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255) NOT NULL,
    department VARCHAR(100) NOT NULL,
    current_semester INT DEFAULT 1,
    cgpa NUMERIC(3, 2) DEFAULT 0.00,
    attendance_rate NUMERIC(5, 2) DEFAULT 100.00,
    status VARCHAR(30) DEFAULT 'ACTIVE',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uk_student_id_inst UNIQUE (institution_id, student_id_number)
);

-- 7. Guardians
CREATE TABLE IF NOT EXISTS guardians (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    full_name VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(30) NOT NULL,
    relationship VARCHAR(50) NOT NULL,
    ward_student_id UUID REFERENCES students(id) ON DELETE SET NULL,
    portal_username VARCHAR(100),
    status VARCHAR(30) DEFAULT 'ACTIVE',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 8. Attendance Records
CREATE TABLE IF NOT EXISTS attendance_records (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    course_code VARCHAR(30) NOT NULL,
    department VARCHAR(100) NOT NULL,
    semester INT DEFAULT 1,
    total_present INT DEFAULT 0,
    total_absent INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 9. Exam Schedules & Gradebooks
CREATE TABLE IF NOT EXISTS exam_schedules (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    exam_name VARCHAR(255) NOT NULL,
    course_code VARCHAR(30) NOT NULL,
    exam_date DATE NOT NULL,
    time_slot VARCHAR(50) NOT NULL,
    room_number VARCHAR(50),
    total_candidates INT DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 10. Fee Structures & Invoices
CREATE TABLE IF NOT EXISTS fee_structures (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    fee_head VARCHAR(255) NOT NULL,
    department VARCHAR(100),
    semester INT DEFAULT 1,
    amount NUMERIC(12, 2) NOT NULL,
    frequency VARCHAR(30) DEFAULT 'SEMESTER',
    due_date DATE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS invoices (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    invoice_number VARCHAR(100) NOT NULL,
    student_id UUID REFERENCES students(id) ON DELETE CASCADE,
    student_name VARCHAR(255) NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    paid_amount NUMERIC(12, 2) DEFAULT 0.00,
    status VARCHAR(30) DEFAULT 'PENDING',
    due_date DATE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    CONSTRAINT uk_invoice_num UNIQUE (institution_id, invoice_number)
);

-- 11. System Settings
CREATE TABLE IF NOT EXISTS system_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    institution_id UUID NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
    system_name VARCHAR(255) DEFAULT 'CERIMS',
    support_email VARCHAR(255) DEFAULT 'support@institution.edu',
    support_phone VARCHAR(50) DEFAULT '+880 2 9876543',
    currency VARCHAR(10) DEFAULT 'BDT',
    timezone VARCHAR(50) DEFAULT 'Asia/Dhaka (GMT+6)',
    maintenance_mode BOOLEAN DEFAULT FALSE,
    registration_enabled BOOLEAN DEFAULT TRUE,
    theme VARCHAR(20) DEFAULT 'light',
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Hostel Rooms
-- institution_id holds the tenant id from the access token.
CREATE TABLE IF NOT EXISTS hostel_rooms (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    hostel_name VARCHAR(100) NOT NULL,
    building VARCHAR(100) NOT NULL,
    floor VARCHAR(100) NOT NULL,
    room_number VARCHAR(100) NOT NULL,
    room_type VARCHAR(20) NOT NULL DEFAULT 'STANDARD' CHECK (room_type IN ('STANDARD', 'DELUXE')),
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    facilities TEXT[] NOT NULL DEFAULT '{}',
    under_maintenance BOOLEAN NOT NULL DEFAULT FALSE,
    notes VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS hostel_rooms_unique_number
    ON hostel_rooms (institution_id, LOWER(hostel_name), LOWER(building), LOWER(room_number));

-- Occupied seats now come from active allocations.
ALTER TABLE hostel_rooms DROP COLUMN IF EXISTS occupied;

-- Hostel Seats: one row per seat, kept in step with the room capacity.
CREATE TABLE IF NOT EXISTS hostel_seats (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    room_id VARCHAR(64) NOT NULL REFERENCES hostel_rooms(id) ON DELETE CASCADE,
    seat_number INTEGER NOT NULL CHECK (seat_number > 0),
    monthly_fee INTEGER NOT NULL DEFAULT 0 CHECK (monthly_fee >= 0),
    reserved BOOLEAN NOT NULL DEFAULT FALSE,
    UNIQUE (room_id, seat_number)
);

CREATE INDEX IF NOT EXISTS hostel_seats_institution ON hostel_seats (institution_id);

-- Rooms created before seats existed.
INSERT INTO hostel_seats (id, institution_id, room_id, seat_number)
SELECT gen_random_uuid()::text, r.institution_id, r.id, n
FROM hostel_rooms r CROSS JOIN LATERAL generate_series(1, r.capacity) AS n
WHERE NOT EXISTS (SELECT 1 FROM hostel_seats s WHERE s.room_id = r.id);

-- Hostel Allocations. room_label and seat_number keep the history readable
-- after a room is deleted.
CREATE TABLE IF NOT EXISTS hostel_allocations (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    student_id VARCHAR(100) NOT NULL,
    student_name VARCHAR(100) NOT NULL,
    department VARCHAR(100) NOT NULL DEFAULT '',
    guardian_phone VARCHAR(20) NOT NULL DEFAULT '',
    preferred_hostel VARCHAR(100) NOT NULL DEFAULT '',
    notes VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Allocated', 'Rejected', 'Vacated')),
    room_id VARCHAR(64) REFERENCES hostel_rooms(id) ON DELETE SET NULL,
    seat_id VARCHAR(64) REFERENCES hostel_seats(id) ON DELETE SET NULL,
    room_label VARCHAR(320) NOT NULL DEFAULT '',
    seat_number INTEGER,
    reject_reason VARCHAR(500) NOT NULL DEFAULT '',
    allocated_at TIMESTAMP WITH TIME ZONE,
    vacated_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_allocations_institution ON hostel_allocations (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hostel_allocations_room ON hostel_allocations (room_id);

CREATE UNIQUE INDEX IF NOT EXISTS hostel_allocations_one_per_seat
    ON hostel_allocations (seat_id) WHERE status = 'Allocated';

CREATE UNIQUE INDEX IF NOT EXISTS hostel_allocations_one_per_student
    ON hostel_allocations (institution_id, LOWER(student_id)) WHERE status IN ('Pending', 'Allocated');

-- Hostel Maintenance Tickets
CREATE TABLE IF NOT EXISTS hostel_maintenance_tickets (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    room_id VARCHAR(64) REFERENCES hostel_rooms(id) ON DELETE SET NULL,
    room_label VARCHAR(320) NOT NULL,
    title VARCHAR(100) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    category VARCHAR(20) NOT NULL DEFAULT 'Other',
    priority VARCHAR(10) NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High')),
    status VARCHAR(20) NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Resolved')),
    blocks_room BOOLEAN NOT NULL DEFAULT FALSE,
    assigned_to VARCHAR(100) NOT NULL DEFAULT '',
    reported_by VARCHAR(255) NOT NULL DEFAULT '',
    resolved_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_tickets_institution ON hostel_maintenance_tickets (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hostel_tickets_room ON hostel_maintenance_tickets (room_id);

-- Hostel Audit Log
CREATE TABLE IF NOT EXISTS hostel_audit_log (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    actor_id VARCHAR(100) NOT NULL,
    actor_email VARCHAR(255) NOT NULL DEFAULT '',
    action VARCHAR(20) NOT NULL,
    entity_type VARCHAR(20) NOT NULL,
    entity_id VARCHAR(64) NOT NULL DEFAULT '',
    summary TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_audit_institution ON hostel_audit_log (institution_id, created_at DESC);

-- An admin can close a room. It stays closed until an admin reopens it.
ALTER TABLE hostel_rooms ADD COLUMN IF NOT EXISTS closed BOOLEAN NOT NULL DEFAULT FALSE;

-- =========================================================================
-- Hostel rent management
-- Financial rows use ON DELETE RESTRICT, or SET NULL with a text snapshot,
-- so deleting a room never removes billing history.
-- =========================================================================

CREATE SEQUENCE IF NOT EXISTS hostel_invoice_number_seq;
CREATE SEQUENCE IF NOT EXISTS hostel_receipt_number_seq;

-- Buildings, so a due day can be set per building.
CREATE TABLE IF NOT EXISTS hostel_buildings (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    hostel_name VARCHAR(100) NOT NULL,
    name VARCHAR(100) NOT NULL,
    due_day INTEGER CHECK (due_day BETWEEN 1 AND 31),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS hostel_buildings_unique_name
    ON hostel_buildings (institution_id, LOWER(hostel_name), LOWER(name));

ALTER TABLE hostel_rooms ADD COLUMN IF NOT EXISTS building_id VARCHAR(64) REFERENCES hostel_buildings(id) ON DELETE SET NULL;
ALTER TABLE hostel_seats ADD COLUMN IF NOT EXISTS due_day INTEGER CHECK (due_day BETWEEN 1 AND 31);

INSERT INTO hostel_buildings (id, institution_id, hostel_name, name)
SELECT gen_random_uuid()::text, r.institution_id, MIN(r.hostel_name), MIN(r.building)
FROM hostel_rooms r
GROUP BY r.institution_id, LOWER(r.hostel_name), LOWER(r.building)
ON CONFLICT DO NOTHING;

UPDATE hostel_rooms r SET building_id = b.id
FROM hostel_buildings b
WHERE r.building_id IS NULL
  AND b.institution_id = r.institution_id
  AND LOWER(b.hostel_name) = LOWER(r.hostel_name)
  AND LOWER(b.name) = LOWER(r.building);

-- Global rent and reminder settings, one row per institution.
CREATE TABLE IF NOT EXISTS hostel_rent_settings (
    institution_id VARCHAR(64) PRIMARY KEY,
    default_due_day INTEGER NOT NULL DEFAULT 10 CHECK (default_due_day BETWEEN 1 AND 31),
    timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Dhaka',
    reminder_days_before INTEGER[] NOT NULL DEFAULT '{3,1}',
    remind_on_due_date BOOLEAN NOT NULL DEFAULT TRUE,
    overdue_first_after_days INTEGER NOT NULL DEFAULT 1,
    overdue_interval_days INTEGER NOT NULL DEFAULT 7,
    reminder_hour INTEGER NOT NULL DEFAULT 9 CHECK (reminder_hour BETWEEN 0 AND 23),
    channels TEXT[] NOT NULL DEFAULT '{IN_APP,EMAIL,SMS}',
    payment_instructions VARCHAR(500) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Student, guardian and rent details on an allocation.
ALTER TABLE hostel_allocations
    ADD COLUMN IF NOT EXISTS student_phone VARCHAR(20) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS student_email VARCHAR(255) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS student_nid VARCHAR(17) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS guardian_name VARCHAR(100) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS guardian_nid VARCHAR(17) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS guardian_relationship VARCHAR(100) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS monthly_rent NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS security_deposit NUMERIC(12,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS start_date DATE,
    ADD COLUMN IF NOT EXISTS end_date DATE,
    ADD COLUMN IF NOT EXISTS first_due_date DATE,
    ADD COLUMN IF NOT EXISTS billing_active BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS billing_from DATE;

-- The rent that applies from each billing month onward.
CREATE TABLE IF NOT EXISTS hostel_allocation_rents (
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE CASCADE,
    effective_month DATE NOT NULL CHECK (EXTRACT(DAY FROM effective_month) = 1),
    monthly_rent NUMERIC(12,2) NOT NULL CHECK (monthly_rent >= 0),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (allocation_id, effective_month)
);

-- Uploaded student and guardian documents. Served only through the API.
CREATE TABLE IF NOT EXISTS hostel_documents (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE CASCADE,
    document_type VARCHAR(20) NOT NULL CHECK (document_type IN ('STUDENT_CARD', 'STUDENT_NID', 'GUARDIAN_NID')),
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(50) NOT NULL,
    size_bytes INTEGER NOT NULL,
    content BYTEA NOT NULL,
    uploaded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (allocation_id, document_type)
);

-- One invoice per allocation per billing month. Rent, due date and location
-- are snapshots, so later changes never rewrite an issued invoice.
CREATE TABLE IF NOT EXISTS hostel_invoices (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    invoice_number VARCHAR(32) NOT NULL UNIQUE,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE RESTRICT,
    student_id VARCHAR(100) NOT NULL,
    student_name VARCHAR(100) NOT NULL,
    building_id VARCHAR(64) REFERENCES hostel_buildings(id) ON DELETE SET NULL,
    room_id VARCHAR(64) REFERENCES hostel_rooms(id) ON DELETE SET NULL,
    seat_id VARCHAR(64) REFERENCES hostel_seats(id) ON DELETE SET NULL,
    hostel_name VARCHAR(100) NOT NULL DEFAULT '',
    building_name VARCHAR(100) NOT NULL DEFAULT '',
    room_number VARCHAR(100) NOT NULL DEFAULT '',
    seat_number INTEGER,
    billing_month DATE NOT NULL CHECK (EXTRACT(DAY FROM billing_month) = 1),
    rent_amount NUMERIC(12,2) NOT NULL CHECK (rent_amount >= 0),
    previous_outstanding NUMERIC(12,2) NOT NULL DEFAULT 0,
    due_date DATE NOT NULL,
    due_source VARCHAR(10) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (allocation_id, billing_month)
);

CREATE INDEX IF NOT EXISTS hostel_invoices_due ON hostel_invoices (institution_id, due_date);
CREATE INDEX IF NOT EXISTS hostel_invoices_student ON hostel_invoices (institution_id, LOWER(student_id));

-- Payments are never deleted. A correction reverses the payment.
CREATE TABLE IF NOT EXISTS hostel_payments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    invoice_id VARCHAR(64) NOT NULL REFERENCES hostel_invoices(id) ON DELETE RESTRICT,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE RESTRICT,
    student_id VARCHAR(100) NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    payment_date DATE NOT NULL,
    method VARCHAR(20) NOT NULL,
    transaction_reference VARCHAR(100) NOT NULL DEFAULT '',
    receipt_number VARCHAR(32) NOT NULL UNIQUE,
    recorded_by VARCHAR(255) NOT NULL DEFAULT '',
    notes VARCHAR(500) NOT NULL DEFAULT '',
    idempotency_key VARCHAR(64),
    status VARCHAR(10) NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Reversed')),
    reversed_at TIMESTAMP WITH TIME ZONE,
    reversed_by VARCHAR(255) NOT NULL DEFAULT '',
    reversal_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_payments_invoice ON hostel_payments (invoice_id);

CREATE UNIQUE INDEX IF NOT EXISTS hostel_payments_unique_reference
    ON hostel_payments (institution_id, LOWER(transaction_reference))
    WHERE transaction_reference <> '' AND status = 'Confirmed';

CREATE UNIQUE INDEX IF NOT EXISTS hostel_payments_unique_request
    ON hostel_payments (institution_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- Authorized corrections to the amount owed on an invoice.
CREATE TABLE IF NOT EXISTS hostel_invoice_adjustments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    invoice_id VARCHAR(64) NOT NULL REFERENCES hostel_invoices(id) ON DELETE RESTRICT,
    amount NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
    reason VARCHAR(500) NOT NULL,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_adjustments_invoice ON hostel_invoice_adjustments (invoice_id);

-- Balances always come from confirmed payments and adjustments.
DROP VIEW IF EXISTS hostel_invoice_balances;
CREATE VIEW hostel_invoice_balances AS
SELECT i.*,
    i.rent_amount + COALESCE(a.total, 0) AS amount_due,
    COALESCE(a.total, 0) AS adjustment_total,
    COALESCE(p.total, 0) AS paid_amount,
    i.rent_amount + COALESCE(a.total, 0) - COALESCE(p.total, 0) AS outstanding_amount
FROM hostel_invoices i
LEFT JOIN (
    SELECT invoice_id, SUM(amount) AS total FROM hostel_invoice_adjustments GROUP BY invoice_id
) a ON a.invoice_id = i.id
LEFT JOIN (
    SELECT invoice_id, SUM(amount) AS total FROM hostel_payments WHERE status = 'Confirmed' GROUP BY invoice_id
) p ON p.invoice_id = i.id;

-- Notification outbox and delivery log. dedupe_key stops repeat sends.
CREATE TABLE IF NOT EXISTS hostel_notifications (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    invoice_id VARCHAR(64) REFERENCES hostel_invoices(id) ON DELETE RESTRICT,
    allocation_id VARCHAR(64) REFERENCES hostel_allocations(id) ON DELETE RESTRICT,
    student_id VARCHAR(100) NOT NULL DEFAULT '',
    student_name VARCHAR(100) NOT NULL DEFAULT '',
    scenario VARCHAR(20) NOT NULL,
    channel VARCHAR(10) NOT NULL CHECK (channel IN ('IN_APP', 'EMAIL', 'SMS')),
    recipient VARCHAR(255) NOT NULL DEFAULT '',
    subject VARCHAR(255) NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Sent', 'Delivered', 'Failed', 'Skipped')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_error VARCHAR(500) NOT NULL DEFAULT '',
    provider_message_id VARCHAR(255) NOT NULL DEFAULT '',
    triggered_by VARCHAR(255) NOT NULL DEFAULT 'system',
    dedupe_key VARCHAR(255) NOT NULL,
    sent_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS hostel_notifications_pending ON hostel_notifications (status, next_attempt_at);
CREATE INDEX IF NOT EXISTS hostel_notifications_list ON hostel_notifications (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hostel_notifications_invoice ON hostel_notifications (invoice_id);

CREATE TABLE IF NOT EXISTS hostel_notification_templates (
    institution_id VARCHAR(64) NOT NULL,
    scenario VARCHAR(20) NOT NULL,
    subject VARCHAR(255) NOT NULL,
    body TEXT NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, scenario)
);

CREATE TABLE IF NOT EXISTS hostel_job_runs (
    id VARCHAR(64) PRIMARY KEY,
    job VARCHAR(50) NOT NULL,
    status VARCHAR(10) NOT NULL,
    details JSONB NOT NULL DEFAULT '{}',
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_job_runs_recent ON hostel_job_runs (job, finished_at DESC);

-- Online rent payments: settings. The first upgrade moves an untouched schedule to the new default.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'hostel_rent_settings' AND column_name = 'brand_name'
    ) THEN
        UPDATE hostel_rent_settings
        SET reminder_days_before = '{7,3,1}', overdue_interval_days = 3
        WHERE reminder_days_before = '{3,1}' AND overdue_interval_days = 7;
    END IF;
END $$;

ALTER TABLE hostel_rent_settings
    ADD COLUMN IF NOT EXISTS brand_name VARCHAR(100) NOT NULL DEFAULT 'Hostel Office',
    ADD COLUMN IF NOT EXISTS allow_partial_online BOOLEAN NOT NULL DEFAULT FALSE,
    ALTER COLUMN reminder_days_before SET DEFAULT '{7,3,1}',
    ALTER COLUMN overdue_interval_days SET DEFAULT 3;

ALTER TABLE hostel_notifications
    ADD COLUMN IF NOT EXISTS payment_id VARCHAR(64) REFERENCES hostel_payments(id) ON DELETE RESTRICT;

-- A row exists only once an admin has changed a method. Without one it is enabled.
CREATE TABLE IF NOT EXISTS hostel_payment_methods (
    institution_id VARCHAR(64) NOT NULL,
    method VARCHAR(20) NOT NULL,
    enabled BOOLEAN NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, method)
);

-- Credentials and tokens are encrypted by the application before they get here.
CREATE TABLE IF NOT EXISTS hostel_gateway_config (
    institution_id VARCHAR(64) NOT NULL,
    provider VARCHAR(20) NOT NULL,
    environment VARCHAR(10) NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox', 'production')),
    api_base_url VARCHAR(255) NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    credentials_encrypted TEXT NOT NULL DEFAULT '',
    token_encrypted TEXT NOT NULL DEFAULT '',
    token_expires_at TIMESTAMP WITH TIME ZONE,
    refresh_expires_at TIMESTAMP WITH TIME ZONE,
    grant_times TIMESTAMP WITH TIME ZONE[] NOT NULL DEFAULT '{}',
    last_test_at TIMESTAMP WITH TIME ZONE,
    last_test_ok BOOLEAN,
    last_test_message VARCHAR(500) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, provider)
);

-- Only a hash of the token is kept, so the database cannot be used to open a link.
CREATE TABLE IF NOT EXISTS hostel_payment_links (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    invoice_id VARCHAR(64) NOT NULL REFERENCES hostel_invoices(id) ON DELETE RESTRICT,
    token_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_payment_links_invoice ON hostel_payment_links (invoice_id);

CREATE TABLE IF NOT EXISTS hostel_gateway_transactions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    provider VARCHAR(20) NOT NULL,
    environment VARCHAR(10) NOT NULL,
    invoice_id VARCHAR(64) NOT NULL REFERENCES hostel_invoices(id) ON DELETE RESTRICT,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE RESTRICT,
    callback_hash CHAR(64) NOT NULL UNIQUE,
    merchant_invoice_number VARCHAR(64) NOT NULL UNIQUE,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    status VARCHAR(10) NOT NULL DEFAULT 'Created'
        CHECK (status IN ('Created', 'Initiated', 'Completed', 'Failed', 'Cancelled', 'Expired', 'Review')),
    gateway_payment_id VARCHAR(100),
    trx_id VARCHAR(100),
    checkout_url TEXT NOT NULL DEFAULT '',
    payment_id VARCHAR(64) UNIQUE REFERENCES hostel_payments(id) ON DELETE RESTRICT,
    status_code VARCHAR(20) NOT NULL DEFAULT '',
    status_message VARCHAR(500) NOT NULL DEFAULT '',
    review_reason VARCHAR(500) NOT NULL DEFAULT '',
    next_check_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS hostel_gateway_unique_payment_id
    ON hostel_gateway_transactions (provider, gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS hostel_gateway_unique_trx
    ON hostel_gateway_transactions (provider, trx_id) WHERE trx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hostel_gateway_open ON hostel_gateway_transactions (status, next_check_at);
CREATE INDEX IF NOT EXISTS hostel_gateway_invoice ON hostel_gateway_transactions (invoice_id);
CREATE INDEX IF NOT EXISTS hostel_gateway_list ON hostel_gateway_transactions (institution_id, created_at DESC);

-- =========================================================================
-- Hostel phase A: rent sync, central charges, meals, visitors, fees
-- =========================================================================

-- Seat fees become money, like allocation rent, so the two can match exactly.
DO $$
BEGIN
    IF (SELECT data_type FROM information_schema.columns
        WHERE table_name = 'hostel_seats' AND column_name = 'monthly_fee') = 'integer' THEN
        ALTER TABLE hostel_seats ALTER COLUMN monthly_fee TYPE NUMERIC(12,2);
    END IF;
END $$;

-- Every rent change, from the seat or from the allocation, in one history.
CREATE TABLE IF NOT EXISTS hostel_rent_changes (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    seat_id VARCHAR(64) REFERENCES hostel_seats(id) ON DELETE SET NULL,
    allocation_id VARCHAR(64) REFERENCES hostel_allocations(id) ON DELETE SET NULL,
    seat_label VARCHAR(255) NOT NULL DEFAULT '',
    student_id VARCHAR(100) NOT NULL DEFAULT '',
    old_amount NUMERIC(12,2),
    new_amount NUMERIC(12,2) NOT NULL,
    effective_month DATE,
    source VARCHAR(20) NOT NULL,
    changed_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_rent_changes_seat ON hostel_rent_changes (seat_id, created_at DESC);

ALTER TABLE hostel_rent_settings
    ADD COLUMN IF NOT EXISTS contact_info VARCHAR(500) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS hostel_rules TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS meal_reminder_threshold NUMERIC(12,2) NOT NULL DEFAULT 500,
    ADD COLUMN IF NOT EXISTS meal_reminder_interval_days INTEGER NOT NULL DEFAULT 3,
    ADD COLUMN IF NOT EXISTS meal_payment_days INTEGER NOT NULL DEFAULT 7;

-- Invoices carry every kind of hostel charge, each traceable to its source.
-- rent_amount holds the base charge for every category.
ALTER TABLE hostel_invoices
    ADD COLUMN IF NOT EXISTS category VARCHAR(10) NOT NULL DEFAULT 'RENT',
    ADD COLUMN IF NOT EXISTS title VARCHAR(200) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS source_type VARCHAR(20),
    ADD COLUMN IF NOT EXISTS source_id VARCHAR(200);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hostel_invoices_category_check') THEN
        ALTER TABLE hostel_invoices ADD CONSTRAINT hostel_invoices_category_check
            CHECK (category IN ('RENT', 'MEAL', 'FEE', 'DEPOSIT'));
    END IF;
END $$;

ALTER TABLE hostel_invoices DROP CONSTRAINT IF EXISTS hostel_invoices_allocation_id_billing_month_key;
CREATE UNIQUE INDEX IF NOT EXISTS hostel_invoices_one_rent_per_month
    ON hostel_invoices (allocation_id, billing_month) WHERE category = 'RENT';
CREATE UNIQUE INDEX IF NOT EXISTS hostel_invoices_one_per_source
    ON hostel_invoices (source_type, source_id) WHERE source_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS hostel_invoices_allocation ON hostel_invoices (allocation_id, category);

-- The lines that make up an invoice. Older rent invoices have none and show one rent line.
CREATE TABLE IF NOT EXISTS hostel_invoice_items (
    id VARCHAR(64) PRIMARY KEY,
    invoice_id VARCHAR(64) NOT NULL REFERENCES hostel_invoices(id) ON DELETE RESTRICT,
    description VARCHAR(255) NOT NULL,
    quantity NUMERIC(10,2) NOT NULL DEFAULT 1,
    unit_price NUMERIC(12,2) NOT NULL,
    amount NUMERIC(12,2) NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS hostel_invoice_items_invoice ON hostel_invoice_items (invoice_id, sort_order);

-- The view was created above, before these columns existed, so it is rebuilt here.
DROP VIEW IF EXISTS hostel_invoice_balances;
CREATE VIEW hostel_invoice_balances AS
SELECT i.*,
    i.rent_amount + COALESCE(a.total, 0) AS amount_due,
    COALESCE(a.total, 0) AS adjustment_total,
    COALESCE(p.total, 0) AS paid_amount,
    i.rent_amount + COALESCE(a.total, 0) - COALESCE(p.total, 0) AS outstanding_amount
FROM hostel_invoices i
LEFT JOIN (
    SELECT invoice_id, SUM(amount) AS total FROM hostel_invoice_adjustments GROUP BY invoice_id
) a ON a.invoice_id = i.id
LEFT JOIN (
    SELECT invoice_id, SUM(amount) AS total FROM hostel_payments WHERE status = 'Confirmed' GROUP BY invoice_id
) p ON p.invoice_id = i.id;

-- Meals. Published meals are locked; corrections cancel and replace them.
CREATE TABLE IF NOT EXISTS hostel_meals (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    title VARCHAR(150) NOT NULL,
    meal_type VARCHAR(20) NOT NULL CHECK (meal_type IN ('Breakfast', 'Lunch', 'Dinner', 'Special Meal', 'Snacks')),
    meal_date DATE NOT NULL,
    category VARCHAR(50) NOT NULL DEFAULT '',
    description VARCHAR(1000) NOT NULL DEFAULT '',
    menu_items JSONB NOT NULL DEFAULT '[]',
    price_per_meal NUMERIC(12,2) NOT NULL CHECK (price_per_meal >= 0),
    special_price NUMERIC(12,2) CHECK (special_price >= 0),
    additional_charge NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (additional_charge >= 0),
    booking_opens_at TIMESTAMP WITH TIME ZONE NOT NULL,
    booking_closes_at TIMESTAMP WITH TIME ZONE NOT NULL,
    collect_from TIMESTAMP WITH TIME ZONE NOT NULL,
    collect_until TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Published', 'Cancelled')),
    published_at TIMESTAMP WITH TIME ZONE,
    published_by VARCHAR(255) NOT NULL DEFAULT '',
    cancelled_at TIMESTAMP WITH TIME ZONE,
    cancelled_by VARCHAR(255) NOT NULL DEFAULT '',
    cancel_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (booking_closes_at > booking_opens_at),
    CHECK (collect_until > collect_from)
);

CREATE INDEX IF NOT EXISTS hostel_meals_list ON hostel_meals (institution_id, meal_date DESC);

CREATE TABLE IF NOT EXISTS hostel_meal_bookings (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    meal_id VARCHAR(64) NOT NULL REFERENCES hostel_meals(id) ON DELETE RESTRICT,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE RESTRICT,
    student_id VARCHAR(100) NOT NULL,
    student_name VARCHAR(100) NOT NULL,
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    unit_price NUMERIC(12,2) NOT NULL,
    invoice_id VARCHAR(64) REFERENCES hostel_invoices(id) ON DELETE RESTRICT,
    status VARCHAR(10) NOT NULL DEFAULT 'Confirmed' CHECK (status IN ('Confirmed', 'Cancelled')),
    booked_by VARCHAR(255) NOT NULL DEFAULT '',
    collected_at TIMESTAMP WITH TIME ZONE,
    cancelled_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS hostel_meal_bookings_one_active
    ON hostel_meal_bookings (meal_id, allocation_id) WHERE status = 'Confirmed';
CREATE INDEX IF NOT EXISTS hostel_meal_bookings_allocation ON hostel_meal_bookings (allocation_id);

-- Visitors and their tickets.
CREATE TABLE IF NOT EXISTS hostel_visitors (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    ticket_number VARCHAR(20) NOT NULL UNIQUE,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE RESTRICT,
    host_student_id VARCHAR(100) NOT NULL,
    host_name VARCHAR(100) NOT NULL,
    host_location VARCHAR(255) NOT NULL DEFAULT '',
    visitor_name VARCHAR(100) NOT NULL,
    visitor_phone VARCHAR(20) NOT NULL,
    visitor_email VARCHAR(255) NOT NULL DEFAULT '',
    visitor_nid VARCHAR(17) NOT NULL DEFAULT '',
    relationship VARCHAR(100) NOT NULL,
    purpose VARCHAR(500) NOT NULL DEFAULT '',
    visit_date DATE NOT NULL,
    expected_arrival TIME NOT NULL,
    expected_departure TIME NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'Pending'
        CHECK (status IN ('Pending', 'Approved', 'Checked In', 'Checked Out', 'Rejected', 'Cancelled')),
    status_reason VARCHAR(500) NOT NULL DEFAULT '',
    checked_in_at TIMESTAMP WITH TIME ZONE,
    checked_in_by VARCHAR(255) NOT NULL DEFAULT '',
    checked_out_at TIMESTAMP WITH TIME ZONE,
    checked_out_by VARCHAR(255) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (expected_departure > expected_arrival)
);

CREATE INDEX IF NOT EXISTS hostel_visitors_list ON hostel_visitors (institution_id, visit_date DESC);
CREATE INDEX IF NOT EXISTS hostel_visitors_host ON hostel_visitors (allocation_id);

CREATE TABLE IF NOT EXISTS hostel_visitor_documents (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    visitor_id VARCHAR(64) NOT NULL REFERENCES hostel_visitors(id) ON DELETE CASCADE,
    document_type VARCHAR(10) NOT NULL CHECK (document_type IN ('PHOTO', 'NID', 'OTHER')),
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(50) NOT NULL,
    size_bytes INTEGER NOT NULL,
    content BYTEA NOT NULL,
    uploaded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (visitor_id, document_type)
);

-- Configurable fees and who they apply to.
CREATE TABLE IF NOT EXISTS hostel_fee_types (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    frequency VARCHAR(10) NOT NULL CHECK (frequency IN ('ONE_TIME', 'MONTHLY')),
    due_days INTEGER NOT NULL DEFAULT 7 CHECK (due_days BETWEEN 0 AND 90),
    effective_date DATE NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, name)
);

CREATE TABLE IF NOT EXISTS hostel_fee_assignments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    fee_type_id VARCHAR(64) NOT NULL REFERENCES hostel_fee_types(id) ON DELETE RESTRICT,
    scope VARCHAR(10) NOT NULL CHECK (scope IN ('ALL', 'BUILDING', 'ROOM', 'SEAT', 'STUDENTS')),
    target_ids TEXT[] NOT NULL DEFAULT '{}',
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS hostel_fee_assignments_type ON hostel_fee_assignments (fee_type_id);

-- Rows shown in an email that is not about one invoice, such as an allocation or a visit ticket.
ALTER TABLE hostel_notifications ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '[]';

-- A photo for each meal, served only through the signed-in API.
ALTER TABLE hostel_meals ADD COLUMN IF NOT EXISTS image BYTEA;
ALTER TABLE hostel_meals ADD COLUMN IF NOT EXISTS image_mime VARCHAR(50);
ALTER TABLE hostel_meals ADD COLUMN IF NOT EXISTS image_name VARCHAR(200);

-- Late fees on overdue rent. Only invoices due on or after late_fee_starts_on are charged,
-- so turning the fee on never charges old debts by surprise.
ALTER TABLE hostel_rent_settings ADD COLUMN IF NOT EXISTS late_fee_type VARCHAR(10) NOT NULL DEFAULT 'NONE';
ALTER TABLE hostel_rent_settings ADD COLUMN IF NOT EXISTS late_fee_value NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE hostel_rent_settings ADD COLUMN IF NOT EXISTS late_fee_grace_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE hostel_rent_settings ADD COLUMN IF NOT EXISTS late_fee_starts_on DATE;

-- Named groups of students, for fees that apply to some students only.
CREATE TABLE IF NOT EXISTS hostel_student_groups (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, name)
);

CREATE TABLE IF NOT EXISTS hostel_student_group_members (
    group_id VARCHAR(64) NOT NULL REFERENCES hostel_student_groups(id) ON DELETE CASCADE,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE CASCADE,
    added_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, allocation_id)
);

DO $$
BEGIN
    ALTER TABLE hostel_fee_assignments DROP CONSTRAINT IF EXISTS hostel_fee_assignments_scope_check;
    ALTER TABLE hostel_fee_assignments ADD CONSTRAINT hostel_fee_assignments_scope_check
        CHECK (scope IN ('ALL', 'BUILDING', 'ROOM', 'SEAT', 'STUDENTS', 'GROUP'));
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'hostel_rent_settings_late_fee_type_check') THEN
        ALTER TABLE hostel_rent_settings ADD CONSTRAINT hostel_rent_settings_late_fee_type_check
            CHECK (late_fee_type IN ('NONE', 'FLAT', 'PERCENT'));
    END IF;
END $$;

-- =========================================================================
-- Identity: tenants, subscriptions, users, roles and permissions.
-- Ids are text so they match the institution ids used by every module.
-- (The older UUID tables "institutions", "users" and "dynamic_roles" above are unused.)
-- =========================================================================
CREATE TABLE IF NOT EXISTS erp_tenants (
    id VARCHAR(64) PRIMARY KEY,
    code VARCHAR(64) NOT NULL UNIQUE,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(50) NOT NULL DEFAULT 'University',
    contact_name VARCHAR(150) NOT NULL DEFAULT '',
    contact_email VARCHAR(255) NOT NULL DEFAULT '',
    contact_phone VARCHAR(30) NOT NULL DEFAULT '',
    address VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('PENDING', 'ACTIVE', 'SUSPENDED', 'REJECTED')),
    status_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_modules (
    id VARCHAR(50) PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    category VARCHAR(50) NOT NULL,
    icon VARCHAR(16) NOT NULL DEFAULT '',
    monthly_price NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (monthly_price >= 0),
    is_core BOOLEAN NOT NULL DEFAULT FALSE,
    is_available BOOLEAN NOT NULL DEFAULT TRUE,
    sort_order INTEGER NOT NULL DEFAULT 0
);

-- Which modules a tenant may use, and until when.
CREATE TABLE IF NOT EXISTS erp_tenant_modules (
    tenant_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    module_id VARCHAR(50) NOT NULL REFERENCES erp_modules(id),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
    starts_on DATE NOT NULL DEFAULT CURRENT_DATE,
    ends_on DATE,
    monthly_price NUMERIC(12,2) NOT NULL DEFAULT 0,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, module_id)
);

CREATE TABLE IF NOT EXISTS erp_subscription_requests (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('REGISTRATION', 'ADD_MODULES')),
    module_ids TEXT[] NOT NULL,
    monthly_total NUMERIC(12,2) NOT NULL,
    billing_cycle VARCHAR(10) NOT NULL DEFAULT 'MONTHLY' CHECK (billing_cycle IN ('MONTHLY', 'YEARLY')),
    status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    note VARCHAR(1000) NOT NULL DEFAULT '',
    requested_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS erp_subscription_one_pending ON erp_subscription_requests (tenant_id) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS erp_roles (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    description VARCHAR(500) NOT NULL DEFAULT '',
    portal_type VARCHAR(20) NOT NULL DEFAULT 'STAFF',
    permissions TEXT[] NOT NULL DEFAULT '{}',
    form_id VARCHAR(64),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS erp_roles_unique_name ON erp_roles (institution_id, LOWER(name));

CREATE TABLE IF NOT EXISTS erp_users (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    username VARCHAR(100) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(30),
    full_name VARCHAR(150) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(64) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
    must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
    linked_type VARCHAR(30),
    linked_id VARCHAR(64),
    profile JSONB NOT NULL DEFAULT '{}',
    failed_logins INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMP WITH TIME ZONE,
    last_login_at TIMESTAMP WITH TIME ZONE,
    password_changed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- A username signs in on its own, so it is unique across every tenant.
CREATE UNIQUE INDEX IF NOT EXISTS erp_users_unique_username ON erp_users (LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS erp_users_unique_email ON erp_users (institution_id, LOWER(email)) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS erp_users_unique_link ON erp_users (institution_id, linked_type, linked_id) WHERE linked_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS erp_users_by_tenant ON erp_users (institution_id, created_at DESC);

-- Per-user exceptions to their role. A DENY always wins over an ALLOW.
CREATE TABLE IF NOT EXISTS erp_user_permission_overrides (
    user_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    permission_key VARCHAR(150) NOT NULL,
    effect VARCHAR(5) NOT NULL CHECK (effect IN ('ALLOW', 'DENY')),
    reason VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, permission_key)
);

CREATE TABLE IF NOT EXISTS erp_audit_log (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    actor_id VARCHAR(64) NOT NULL DEFAULT '',
    actor_email VARCHAR(255) NOT NULL DEFAULT '',
    action VARCHAR(50) NOT NULL,
    entity_type VARCHAR(50) NOT NULL,
    entity_id VARCHAR(64) NOT NULL DEFAULT '',
    summary VARCHAR(2000) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS erp_audit_by_tenant ON erp_audit_log (institution_id, created_at DESC);

-- Form builder. A form has numbered versions; only the published one takes answers,
-- and each answer records the version it was made against.
CREATE TABLE IF NOT EXISTS erp_forms (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    slug VARCHAR(120) NOT NULL,
    title VARCHAR(200) NOT NULL,
    description VARCHAR(1000) NOT NULL DEFAULT '',
    form_type VARCHAR(20) NOT NULL DEFAULT 'permanent',
    purpose VARCHAR(20) NOT NULL DEFAULT 'GENERAL' CHECK (purpose IN ('GENERAL', 'USER_PROFILE', 'FEATURE')),
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
    published_version INTEGER,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, slug)
);

CREATE TABLE IF NOT EXISTS erp_form_versions (
    form_id VARCHAR(64) NOT NULL REFERENCES erp_forms(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    fields JSONB NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'RETIRED')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    published_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (form_id, version)
);

CREATE TABLE IF NOT EXISTS erp_form_submissions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    form_id VARCHAR(64) NOT NULL REFERENCES erp_forms(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    data JSONB NOT NULL,
    submitted_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS erp_form_submissions_by_form ON erp_form_submissions (form_id, created_at DESC);

-- Feature builder. A feature is metadata: a form for its records, the columns of its
-- list, and its own permissions. Records are kept as JSON against that form.
CREATE TABLE IF NOT EXISTS erp_features (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    module_id VARCHAR(50) NOT NULL,
    key VARCHAR(60) NOT NULL,
    name VARCHAR(150) NOT NULL,
    description VARCHAR(1000) NOT NULL DEFAULT '',
    icon VARCHAR(16) NOT NULL DEFAULT '',
    form_id VARCHAR(64) NOT NULL REFERENCES erp_forms(id) ON DELETE CASCADE,
    list_columns TEXT[] NOT NULL DEFAULT '{}',
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, module_id, key)
);

CREATE TABLE IF NOT EXISTS erp_feature_records (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    feature_id VARCHAR(64) NOT NULL REFERENCES erp_features(id) ON DELETE CASCADE,
    form_version INTEGER NOT NULL,
    data JSONB NOT NULL,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS erp_feature_records_by_feature ON erp_feature_records (feature_id, created_at DESC);

-- A custom role may build on another role (custom or built-in staff role).
ALTER TABLE erp_roles ADD COLUMN IF NOT EXISTS parent_role_id VARCHAR(64);

-- Which students a guardian account may see in the portal.
CREATE TABLE IF NOT EXISTS erp_guardian_links (
    guardian_user_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    student_id VARCHAR(100) NOT NULL,
    relationship VARCHAR(100) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (guardian_user_id, student_id)
);

-- Money owed back to a student, for example for a paid meal that was cancelled.
CREATE TABLE IF NOT EXISTS hostel_refunds (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    allocation_id VARCHAR(64) NOT NULL REFERENCES hostel_allocations(id) ON DELETE CASCADE,
    invoice_id VARCHAR(64) NOT NULL REFERENCES hostel_invoices(id),
    source_type VARCHAR(30) NOT NULL,
    source_id VARCHAR(64) NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    reason VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'DUE' CHECK (status IN ('DUE', 'PAID')),
    method VARCHAR(30) NOT NULL DEFAULT '',
    reference VARCHAR(100) NOT NULL DEFAULT '',
    paid_on DATE,
    paid_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (source_type, source_id)
);

CREATE INDEX IF NOT EXISTS hostel_refunds_by_status ON hostel_refunds (institution_id, status);

-- Settings kept per institution, one row per settings page.
CREATE TABLE IF NOT EXISTS erp_settings (
    tenant_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    section VARCHAR(30) NOT NULL,
    data JSONB NOT NULL DEFAULT '{}',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (tenant_id, section)
);

-- Table designs from the table builder.
CREATE TABLE IF NOT EXISTS erp_tables (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    table_name VARCHAR(100) NOT NULL,
    slug VARCHAR(100) NOT NULL,
    is_exportable BOOLEAN NOT NULL DEFAULT TRUE,
    columns JSONB NOT NULL,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, slug)
);

-- What each institution owes the platform, and what it paid.
ALTER TABLE erp_tenants ADD COLUMN IF NOT EXISTS billing_cycle VARCHAR(10) NOT NULL DEFAULT 'MONTHLY';

CREATE TABLE IF NOT EXISTS erp_subscription_invoices (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    invoice_number VARCHAR(40) NOT NULL UNIQUE,
    period_start DATE NOT NULL,
    period_end DATE NOT NULL,
    billing_cycle VARCHAR(10) NOT NULL,
    lines JSONB NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    due_date DATE NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'VOID')),
    void_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, period_start)
);

CREATE TABLE IF NOT EXISTS erp_subscription_payments (
    id VARCHAR(64) PRIMARY KEY,
    invoice_id VARCHAR(64) NOT NULL REFERENCES erp_subscription_invoices(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    method VARCHAR(30) NOT NULL,
    reference VARCHAR(100) NOT NULL DEFAULT '',
    paid_on DATE NOT NULL,
    recorded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS erp_subscription_payments_unique_reference
    ON erp_subscription_payments (method, reference) WHERE reference <> '';

-- Only institutions that signed up through registration are billed, unless the platform turns it on.
ALTER TABLE erp_tenants ADD COLUMN IF NOT EXISTS billing_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE erp_subscription_invoices ALTER COLUMN invoice_number TYPE VARCHAR(100);

-- =========================================================================
-- Academics: structure, people, classes, attendance and examinations.
-- A student's student_no is the same ID the hostel and portal use.
-- =========================================================================
CREATE TABLE IF NOT EXISTS acad_departments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    name VARCHAR(150) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE TABLE IF NOT EXISTS acad_programs (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    department_id VARCHAR(64) NOT NULL REFERENCES acad_departments(id),
    code VARCHAR(20) NOT NULL,
    name VARCHAR(150) NOT NULL,
    term_label VARCHAR(20) NOT NULL DEFAULT 'Semester',
    term_count INTEGER NOT NULL CHECK (term_count BETWEEN 1 AND 20),
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE TABLE IF NOT EXISTS acad_sessions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, name),
    CHECK (ends_on > starts_on)
);

CREATE UNIQUE INDEX IF NOT EXISTS acad_sessions_one_current ON acad_sessions (institution_id) WHERE is_current;

CREATE TABLE IF NOT EXISTS acad_teachers (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    employee_no VARCHAR(40) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(30),
    department_id VARCHAR(64) REFERENCES acad_departments(id),
    designation VARCHAR(100) NOT NULL DEFAULT '',
    qualification VARCHAR(200) NOT NULL DEFAULT '',
    joined_on DATE,
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ON_LEAVE', 'INACTIVE')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, employee_no)
);

CREATE TABLE IF NOT EXISTS acad_sections (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    program_id VARCHAR(64) NOT NULL REFERENCES acad_programs(id),
    session_id VARCHAR(64) NOT NULL REFERENCES acad_sessions(id),
    term_no INTEGER NOT NULL CHECK (term_no >= 1),
    name VARCHAR(30) NOT NULL,
    capacity INTEGER NOT NULL DEFAULT 60 CHECK (capacity BETWEEN 1 AND 1000),
    class_teacher_id VARCHAR(64) REFERENCES acad_teachers(id),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (program_id, session_id, term_no, name)
);

CREATE TABLE IF NOT EXISTS acad_courses (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    department_id VARCHAR(64) NOT NULL REFERENCES acad_departments(id),
    code VARCHAR(20) NOT NULL,
    title VARCHAR(200) NOT NULL,
    credits NUMERIC(4,2) NOT NULL CHECK (credits > 0 AND credits <= 20),
    course_type VARCHAR(10) NOT NULL DEFAULT 'THEORY' CHECK (course_type IN ('THEORY', 'LAB', 'PROJECT')),
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

CREATE TABLE IF NOT EXISTS acad_students (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    student_no VARCHAR(40) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(30),
    date_of_birth DATE,
    gender VARCHAR(10) NOT NULL DEFAULT '' CHECK (gender IN ('', 'MALE', 'FEMALE', 'OTHER')),
    address VARCHAR(500) NOT NULL DEFAULT '',
    program_id VARCHAR(64) NOT NULL REFERENCES acad_programs(id),
    section_id VARCHAR(64) REFERENCES acad_sections(id),
    admission_date DATE NOT NULL DEFAULT CURRENT_DATE,
    status VARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'GRADUATED', 'DROPPED')),
    status_reason VARCHAR(500) NOT NULL DEFAULT '',
    guardian_name VARCHAR(150) NOT NULL DEFAULT '',
    guardian_phone VARCHAR(30) NOT NULL DEFAULT '',
    guardian_email VARCHAR(255) NOT NULL DEFAULT '',
    guardian_relationship VARCHAR(50) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS acad_students_unique_no ON acad_students (institution_id, LOWER(student_no));
CREATE INDEX IF NOT EXISTS acad_students_by_section ON acad_students (section_id);

-- A course taught to one section by one teacher.
CREATE TABLE IF NOT EXISTS acad_classes (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    course_id VARCHAR(64) NOT NULL REFERENCES acad_courses(id),
    section_id VARCHAR(64) NOT NULL REFERENCES acad_sections(id),
    teacher_id VARCHAR(64) REFERENCES acad_teachers(id),
    results_published_at TIMESTAMP WITH TIME ZONE,
    results_published_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (course_id, section_id)
);

CREATE TABLE IF NOT EXISTS acad_attendance_sessions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    held_on DATE NOT NULL,
    slot VARCHAR(30) NOT NULL DEFAULT '1',
    topic VARCHAR(200) NOT NULL DEFAULT '',
    taken_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (class_id, held_on, slot)
);

CREATE TABLE IF NOT EXISTS acad_attendance_marks (
    session_id VARCHAR(64) NOT NULL REFERENCES acad_attendance_sessions(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    status VARCHAR(8) NOT NULL CHECK (status IN ('PRESENT', 'ABSENT', 'LATE', 'EXCUSED')),
    note VARCHAR(200) NOT NULL DEFAULT '',
    PRIMARY KEY (session_id, student_id)
);

-- An exam belongs to a session; each class gets one assessment for it.
CREATE TABLE IF NOT EXISTS acad_exams (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    session_id VARCHAR(64) NOT NULL REFERENCES acad_sessions(id),
    name VARCHAR(100) NOT NULL,
    weight NUMERIC(5,2) NOT NULL CHECK (weight > 0 AND weight <= 100),
    default_max_marks NUMERIC(6,2) NOT NULL DEFAULT 100 CHECK (default_max_marks > 0),
    starts_on DATE,
    ends_on DATE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (session_id, name)
);

CREATE TABLE IF NOT EXISTS acad_assessments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    exam_id VARCHAR(64) NOT NULL REFERENCES acad_exams(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    max_marks NUMERIC(6,2) NOT NULL CHECK (max_marks > 0),
    exam_date DATE,
    locked_at TIMESTAMP WITH TIME ZONE,
    locked_by VARCHAR(255) NOT NULL DEFAULT '',
    UNIQUE (exam_id, class_id)
);

CREATE TABLE IF NOT EXISTS acad_marks (
    assessment_id VARCHAR(64) NOT NULL REFERENCES acad_assessments(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    marks NUMERIC(6,2),
    is_absent BOOLEAN NOT NULL DEFAULT FALSE,
    entered_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (assessment_id, student_id),
    CHECK (marks IS NULL OR marks >= 0)
);

-- ======================================================================
-- Finance: fee heads, fee structure, invoices, adjustments and payments
-- ======================================================================

CREATE SEQUENCE IF NOT EXISTS fin_invoice_number_seq;
CREATE SEQUENCE IF NOT EXISTS fin_receipt_number_seq;

CREATE TABLE IF NOT EXISTS fin_fee_heads (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    name VARCHAR(100) NOT NULL,
    category VARCHAR(20) NOT NULL DEFAULT 'TUITION',
    frequency VARCHAR(20) NOT NULL DEFAULT 'PER_TERM',
    default_amount NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (default_amount >= 0),
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, code)
);

-- The amount of a fee head for one program. Without a rate the default amount applies.
CREATE TABLE IF NOT EXISTS fin_fee_rates (
    fee_head_id VARCHAR(64) NOT NULL REFERENCES fin_fee_heads(id) ON DELETE CASCADE,
    program_id VARCHAR(64) NOT NULL REFERENCES acad_programs(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    PRIMARY KEY (fee_head_id, program_id)
);

-- Student details are snapshots, so later profile edits never rewrite an issued invoice.
CREATE TABLE IF NOT EXISTS fin_invoices (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    invoice_number VARCHAR(40) NOT NULL UNIQUE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id),
    student_no VARCHAR(40) NOT NULL,
    student_name VARCHAR(150) NOT NULL,
    program_name VARCHAR(150) NOT NULL DEFAULT '',
    title VARCHAR(150) NOT NULL,
    issued_on DATE NOT NULL DEFAULT CURRENT_DATE,
    due_date DATE NOT NULL,
    total_amount NUMERIC(12,2) NOT NULL CHECK (total_amount >= 0),
    status VARCHAR(10) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'CANCELLED')),
    cancel_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- A student is billed once per title: generating "Spring 2026 Tuition" twice skips them.
CREATE UNIQUE INDEX IF NOT EXISTS fin_invoices_one_per_title ON fin_invoices (student_id, LOWER(title)) WHERE status = 'ISSUED';
CREATE INDEX IF NOT EXISTS fin_invoices_by_tenant ON fin_invoices (institution_id, due_date);

CREATE TABLE IF NOT EXISTS fin_invoice_items (
    id VARCHAR(64) PRIMARY KEY,
    invoice_id VARCHAR(64) NOT NULL REFERENCES fin_invoices(id) ON DELETE CASCADE,
    fee_head_id VARCHAR(64) REFERENCES fin_fee_heads(id),
    description VARCHAR(150) NOT NULL,
    amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0)
);

-- Waivers and discounts are negative, fines are positive.
CREATE TABLE IF NOT EXISTS fin_adjustments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    invoice_id VARCHAR(64) NOT NULL REFERENCES fin_invoices(id),
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('WAIVER', 'DISCOUNT', 'FINE')),
    amount NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
    reason VARCHAR(500) NOT NULL,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Payments are never deleted. A correction reverses the payment.
CREATE TABLE IF NOT EXISTS fin_payments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    invoice_id VARCHAR(64) NOT NULL REFERENCES fin_invoices(id),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    paid_on DATE NOT NULL,
    method VARCHAR(10) NOT NULL,
    reference VARCHAR(100) NOT NULL DEFAULT '',
    receipt_number VARCHAR(40) NOT NULL UNIQUE,
    notes VARCHAR(500) NOT NULL DEFAULT '',
    idempotency_key VARCHAR(64),
    status VARCHAR(10) NOT NULL DEFAULT 'CONFIRMED' CHECK (status IN ('CONFIRMED', 'REVERSED')),
    recorded_by VARCHAR(255) NOT NULL DEFAULT '',
    reversed_at TIMESTAMP WITH TIME ZONE,
    reversed_by VARCHAR(255) NOT NULL DEFAULT '',
    reversal_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS fin_payments_by_invoice ON fin_payments (invoice_id);
CREATE UNIQUE INDEX IF NOT EXISTS fin_payments_unique_reference ON fin_payments (institution_id, LOWER(reference)) WHERE reference <> '' AND status = 'CONFIRMED';
CREATE UNIQUE INDEX IF NOT EXISTS fin_payments_unique_request ON fin_payments (institution_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

DROP VIEW IF EXISTS fin_invoice_balances;
CREATE VIEW fin_invoice_balances AS
SELECT i.*,
    COALESCE(a.total, 0) AS adjustment_total,
    i.total_amount + COALESCE(a.total, 0) AS amount_due,
    COALESCE(p.total, 0) AS paid_amount,
    i.total_amount + COALESCE(a.total, 0) - COALESCE(p.total, 0) AS outstanding_amount
FROM fin_invoices i
LEFT JOIN (SELECT invoice_id, SUM(amount) AS total FROM fin_adjustments GROUP BY invoice_id) a ON a.invoice_id = i.id
LEFT JOIN (SELECT invoice_id, SUM(amount) AS total FROM fin_payments WHERE status = 'CONFIRMED' GROUP BY invoice_id) p ON p.invoice_id = i.id;

-- ======================================================================
-- Notices
-- ======================================================================

CREATE TABLE IF NOT EXISTS notices (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    category VARCHAR(20) NOT NULL DEFAULT 'GENERAL',
    audience VARCHAR(20) NOT NULL DEFAULT 'ALL',
    display VARCHAR(10) NOT NULL DEFAULT 'BOARD' CHECK (display IN ('BOARD', 'POPUP')),
    is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
    publish_at TIMESTAMP WITH TIME ZONE,
    expires_at TIMESTAMP WITH TIME ZONE,
    published_at TIMESTAMP WITH TIME ZONE,
    emailed_at TIMESTAMP WITH TIME ZONE,
    emailed_count INTEGER NOT NULL DEFAULT 0,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS notices_by_tenant ON notices (institution_id, status);

-- ======================================================================
-- Library
-- ======================================================================

CREATE TABLE IF NOT EXISTS lib_settings (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    loan_days INTEGER NOT NULL DEFAULT 14 CHECK (loan_days BETWEEN 1 AND 365),
    fine_per_day NUMERIC(10,2) NOT NULL DEFAULT 5 CHECK (fine_per_day >= 0),
    max_loans INTEGER NOT NULL DEFAULT 3 CHECK (max_loans BETWEEN 1 AND 50),
    max_renewals INTEGER NOT NULL DEFAULT 1 CHECK (max_renewals BETWEEN 0 AND 10)
);

CREATE TABLE IF NOT EXISTS lib_books (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    isbn VARCHAR(20) NOT NULL DEFAULT '',
    title VARCHAR(250) NOT NULL,
    author VARCHAR(200) NOT NULL DEFAULT '',
    publisher VARCHAR(200) NOT NULL DEFAULT '',
    category VARCHAR(100) NOT NULL DEFAULT '',
    edition VARCHAR(50) NOT NULL DEFAULT '',
    shelf VARCHAR(50) NOT NULL DEFAULT '',
    total_copies INTEGER NOT NULL CHECK (total_copies BETWEEN 0 AND 10000),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS lib_books_unique_isbn ON lib_books (institution_id, isbn) WHERE isbn <> '';

-- A borrower is a student or a teacher; name and number are snapshots.
CREATE TABLE IF NOT EXISTS lib_loans (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    book_id VARCHAR(64) NOT NULL REFERENCES lib_books(id),
    borrower_type VARCHAR(10) NOT NULL CHECK (borrower_type IN ('STUDENT', 'TEACHER')),
    borrower_id VARCHAR(64) NOT NULL,
    borrower_no VARCHAR(40) NOT NULL,
    borrower_name VARCHAR(150) NOT NULL,
    issued_on DATE NOT NULL,
    due_on DATE NOT NULL,
    renewals INTEGER NOT NULL DEFAULT 0,
    returned_on DATE,
    fine_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (fine_amount >= 0),
    fine_status VARCHAR(10) NOT NULL DEFAULT 'NONE' CHECK (fine_status IN ('NONE', 'DUE', 'PAID', 'WAIVED')),
    fine_settled_by VARCHAR(255) NOT NULL DEFAULT '',
    fine_note VARCHAR(500) NOT NULL DEFAULT '',
    issued_by VARCHAR(255) NOT NULL DEFAULT '',
    returned_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS lib_loans_open ON lib_loans (institution_id, borrower_type, borrower_id) WHERE returned_on IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lib_loans_one_copy_each ON lib_loans (book_id, borrower_type, borrower_id) WHERE returned_on IS NULL;

-- ======================================================================
-- HR: staff, salaries, leave and payroll
-- ======================================================================

-- Non-teaching staff. Teachers stay in acad_teachers; HR treats both as employees.
CREATE TABLE IF NOT EXISTS hr_staff (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    employee_no VARCHAR(40) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(30),
    department VARCHAR(100) NOT NULL DEFAULT '',
    designation VARCHAR(100) NOT NULL DEFAULT '',
    joined_on DATE,
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ON_LEAVE', 'INACTIVE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS hr_staff_unique_no ON hr_staff (institution_id, LOWER(employee_no));

-- The current salary of one employee (teacher or staff).
CREATE TABLE IF NOT EXISTS hr_salaries (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    person_type VARCHAR(10) NOT NULL CHECK (person_type IN ('TEACHER', 'STAFF')),
    person_id VARCHAR(64) NOT NULL,
    basic NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (basic >= 0),
    house_rent NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (house_rent >= 0),
    medical NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (medical >= 0),
    transport NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (transport >= 0),
    other_allowance NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (other_allowance >= 0),
    tax NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (tax >= 0),
    provident_fund NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (provident_fund >= 0),
    other_deduction NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (other_deduction >= 0),
    bank_account VARCHAR(60) NOT NULL DEFAULT '',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, person_type, person_id)
);

CREATE TABLE IF NOT EXISTS hr_leave_types (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    days_per_year INTEGER NOT NULL CHECK (days_per_year BETWEEN 0 AND 365),
    is_paid BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (institution_id, name)
);

CREATE TABLE IF NOT EXISTS hr_leave_requests (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    person_type VARCHAR(10) NOT NULL CHECK (person_type IN ('TEACHER', 'STAFF')),
    person_id VARCHAR(64) NOT NULL,
    employee_no VARCHAR(40) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    leave_type_id VARCHAR(64) NOT NULL REFERENCES hr_leave_types(id),
    from_date DATE NOT NULL,
    to_date DATE NOT NULL,
    days INTEGER NOT NULL CHECK (days > 0),
    reason VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (to_date >= from_date)
);

CREATE INDEX IF NOT EXISTS hr_leave_by_person ON hr_leave_requests (institution_id, person_type, person_id);

-- One payroll per month. A draft can be regenerated; approved and paid runs are fixed.
CREATE TABLE IF NOT EXISTS hr_payroll_runs (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    month DATE NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED', 'PAID')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    approved_by VARCHAR(255) NOT NULL DEFAULT '',
    approved_at TIMESTAMP WITH TIME ZONE,
    paid_by VARCHAR(255) NOT NULL DEFAULT '',
    paid_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, month)
);

CREATE TABLE IF NOT EXISTS hr_payslips (
    id VARCHAR(64) PRIMARY KEY,
    run_id VARCHAR(64) NOT NULL REFERENCES hr_payroll_runs(id) ON DELETE CASCADE,
    person_type VARCHAR(10) NOT NULL,
    person_id VARCHAR(64) NOT NULL,
    employee_no VARCHAR(40) NOT NULL,
    full_name VARCHAR(150) NOT NULL,
    designation VARCHAR(100) NOT NULL DEFAULT '',
    bank_account VARCHAR(60) NOT NULL DEFAULT '',
    basic NUMERIC(12,2) NOT NULL,
    allowances NUMERIC(12,2) NOT NULL,
    deductions NUMERIC(12,2) NOT NULL,
    unpaid_leave_days INTEGER NOT NULL DEFAULT 0,
    leave_deduction NUMERIC(12,2) NOT NULL DEFAULT 0,
    net_pay NUMERIC(12,2) NOT NULL,
    UNIQUE (run_id, person_type, person_id)
);

-- Checked at commit, so deleting a whole tenant can cascade in any order.
-- The services still refuse to delete records that are in use.
ALTER TABLE fin_invoice_items ALTER CONSTRAINT fin_invoice_items_fee_head_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE fin_invoices ALTER CONSTRAINT fin_invoices_student_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE fin_adjustments ALTER CONSTRAINT fin_adjustments_invoice_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE fin_payments ALTER CONSTRAINT fin_payments_invoice_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE lib_loans ALTER CONSTRAINT lib_loans_book_id_fkey DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE hr_leave_requests ALTER CONSTRAINT hr_leave_requests_leave_type_id_fkey DEFERRABLE INITIALLY DEFERRED;

-- =========================================================================
-- User management: the subscription owner, role registration forms,
-- delivery of sign-in details and the email log.
-- =========================================================================
-- The account that registered the institution. It keeps full access and is kept
-- apart from the operational users an admin manages.
ALTER TABLE erp_tenants ADD COLUMN IF NOT EXISTS owner_user_id VARCHAR(64);
UPDATE erp_tenants t SET owner_user_id = (
  SELECT u.id FROM erp_users u WHERE u.institution_id = t.id AND u.role = 'ADMIN' AND u.created_by = 'registration'
  ORDER BY u.created_at LIMIT 1)
WHERE t.owner_user_id IS NULL;

-- The registration form of a built-in role. Custom roles keep theirs on erp_roles.form_id.
CREATE TABLE IF NOT EXISTS erp_role_forms (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    role_id VARCHAR(64) NOT NULL,
    form_id VARCHAR(64) NOT NULL REFERENCES erp_forms(id) ON DELETE CASCADE,
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, role_id)
);

-- When the sign-in details last reached the user. NULL means they never did.
ALTER TABLE erp_users ADD COLUMN IF NOT EXISTS credentials_sent_at TIMESTAMP WITH TIME ZONE;
UPDATE erp_users SET credentials_sent_at = COALESCE(last_login_at, created_at)
WHERE credentials_sent_at IS NULL AND must_change_password = FALSE;

-- The registration answers a user was created from. They go when the user is deleted.
ALTER TABLE erp_form_submissions ADD COLUMN IF NOT EXISTS user_id VARCHAR(64);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_form_submissions_user_fk') THEN
    ALTER TABLE erp_form_submissions ADD CONSTRAINT erp_form_submissions_user_fk
      FOREIGN KEY (user_id) REFERENCES erp_users(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED;
  END IF;
END $$;

-- Every account email: who, what kind, and whether it went. Never the password.
CREATE TABLE IF NOT EXISTS erp_email_log (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64),
    kind VARCHAR(40) NOT NULL,
    recipient VARCHAR(255) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL CHECK (status IN ('SENT', 'FAILED')),
    error VARCHAR(500) NOT NULL DEFAULT '',
    sent_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS erp_email_log_by_user ON erp_email_log (institution_id, user_id, created_at DESC);

-- Activity per person, for the admin's and the platform owner's activity views.
CREATE INDEX IF NOT EXISTS erp_audit_by_actor ON erp_audit_log (institution_id, actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS hostel_audit_by_actor ON hostel_audit_log (institution_id, actor_id, created_at DESC);

-- Where each action came from: the IP address and the browser's User-Agent.
ALTER TABLE erp_audit_log ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE erp_audit_log ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500) NOT NULL DEFAULT '';
ALTER TABLE hostel_audit_log ADD COLUMN IF NOT EXISTS ip_address VARCHAR(64) NOT NULL DEFAULT '';
ALTER TABLE hostel_audit_log ADD COLUMN IF NOT EXISTS user_agent VARCHAR(500) NOT NULL DEFAULT '';

-- ======================================================================
-- Inventory: stores, stock items, an append-only stock ledger,
-- store-to-store transfers and the fixed asset register.
-- ======================================================================

-- A place stock is kept: the central store, a lab store, a department cupboard.
CREATE TABLE IF NOT EXISTS inv_stores (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    name VARCHAR(120) NOT NULL,
    location VARCHAR(200) NOT NULL DEFAULT '',
    manager VARCHAR(150) NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS inv_stores_unique_code ON inv_stores (institution_id, LOWER(code));

-- Consumable stock: paper, pens, chemicals, cleaning supplies, spare parts.
-- avg_cost is the weighted average cost of everything on hand, across all stores.
CREATE TABLE IF NOT EXISTS inv_items (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    sku VARCHAR(40) NOT NULL,
    barcode VARCHAR(64) NOT NULL DEFAULT '',
    name VARCHAR(200) NOT NULL,
    description VARCHAR(1000) NOT NULL DEFAULT '',
    category VARCHAR(100) NOT NULL DEFAULT '',
    brand VARCHAR(100) NOT NULL DEFAULT '',
    unit VARCHAR(30) NOT NULL DEFAULT 'Piece',
    reorder_level NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
    max_level NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (max_level >= 0),
    avg_cost NUMERIC(20,8) NOT NULL DEFAULT 0 CHECK (avg_cost >= 0),
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ARCHIVED')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS inv_items_unique_sku ON inv_items (institution_id, LOWER(sku));
CREATE UNIQUE INDEX IF NOT EXISTS inv_items_unique_barcode ON inv_items (institution_id, barcode) WHERE barcode <> '';

-- What is on hand per item and store. Only changed together with a ledger row, under a row lock.
CREATE TABLE IF NOT EXISTS inv_balances (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES inv_items(id) DEFERRABLE INITIALLY DEFERRED,
    store_id VARCHAR(64) NOT NULL REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    quantity NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    PRIMARY KEY (item_id, store_id)
);

-- Store-to-store transfers: requested, approved (stock leaves), then received (stock arrives).
CREATE TABLE IF NOT EXISTS inv_transfers (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    transfer_no VARCHAR(30) NOT NULL,
    from_store_id VARCHAR(64) NOT NULL REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    to_store_id VARCHAR(64) NOT NULL REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    status VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'IN_TRANSIT', 'RECEIVED', 'REJECTED', 'CANCELLED')),
    note VARCHAR(500) NOT NULL DEFAULT '',
    decision_note VARCHAR(500) NOT NULL DEFAULT '',
    requested_by VARCHAR(255) NOT NULL DEFAULT '',
    approved_by VARCHAR(255) NOT NULL DEFAULT '',
    approved_at TIMESTAMP WITH TIME ZONE,
    received_by VARCHAR(255) NOT NULL DEFAULT '',
    received_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (from_store_id <> to_store_id)
);
CREATE INDEX IF NOT EXISTS inv_transfers_by_status ON inv_transfers (institution_id, status);

CREATE TABLE IF NOT EXISTS inv_transfer_lines (
    transfer_id VARCHAR(64) NOT NULL REFERENCES inv_transfers(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES inv_items(id) DEFERRABLE INITIALLY DEFERRED,
    quantity NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
    PRIMARY KEY (transfer_id, item_id)
);

-- The stock ledger. Rows are only ever added: a mistake is corrected by a REVERSAL row,
-- never by editing history. quantity is signed: stock in is positive, stock out negative.
CREATE TABLE IF NOT EXISTS inv_movements (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    doc_no VARCHAR(30) NOT NULL,
    item_id VARCHAR(64) NOT NULL REFERENCES inv_items(id) DEFERRABLE INITIALLY DEFERRED,
    store_id VARCHAR(64) NOT NULL REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    kind VARCHAR(12) NOT NULL CONSTRAINT inv_movements_kind_check CHECK (kind IN ('OPENING', 'RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT', 'DAMAGE', 'LOSS', 'TRANSFER_OUT', 'TRANSFER_IN', 'REVERSAL', 'CONSUMPTION', 'WASTAGE')),
    quantity NUMERIC(14,3) NOT NULL CHECK (quantity <> 0),
    unit_cost NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    balance_after NUMERIC(14,3) NOT NULL CHECK (balance_after >= 0),
    party VARCHAR(200) NOT NULL DEFAULT '',
    reference VARCHAR(100) NOT NULL DEFAULT '',
    note VARCHAR(500) NOT NULL DEFAULT '',
    transfer_id VARCHAR(64) REFERENCES inv_transfers(id) DEFERRABLE INITIALLY DEFERRED,
    reverses_id VARCHAR(64) REFERENCES inv_movements(id) DEFERRABLE INITIALLY DEFERRED,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inv_movements_by_item ON inv_movements (institution_id, item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS inv_movements_by_time ON inv_movements (institution_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS inv_movements_reversed_once ON inv_movements (reverses_id) WHERE reverses_id IS NOT NULL;

-- History cannot be rewritten, even by a bug or a hand-written UPDATE.
CREATE OR REPLACE FUNCTION inv_ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'The stock ledger cannot be edited. Record a reversal instead.';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS inv_movements_no_update ON inv_movements;
CREATE TRIGGER inv_movements_no_update BEFORE UPDATE ON inv_movements FOR EACH ROW EXECUTE FUNCTION inv_ledger_append_only();

-- Fixed assets, tracked one by one: computers, lab equipment, furniture, projectors.
CREATE TABLE IF NOT EXISTS inv_assets (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    asset_tag VARCHAR(40) NOT NULL,
    name VARCHAR(200) NOT NULL,
    category VARCHAR(100) NOT NULL DEFAULT '',
    brand VARCHAR(100) NOT NULL DEFAULT '',
    model VARCHAR(100) NOT NULL DEFAULT '',
    serial_no VARCHAR(100) NOT NULL DEFAULT '',
    store_id VARCHAR(64) REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    location VARCHAR(200) NOT NULL DEFAULT '',
    supplier VARCHAR(200) NOT NULL DEFAULT '',
    purchase_cost NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (purchase_cost >= 0),
    purchased_on DATE,
    warranty_until DATE,
    condition VARCHAR(10) NOT NULL DEFAULT 'GOOD' CHECK (condition IN ('NEW', 'GOOD', 'FAIR', 'POOR')),
    status VARCHAR(12) NOT NULL DEFAULT 'AVAILABLE' CHECK (status IN ('AVAILABLE', 'ASSIGNED', 'UNDER_REPAIR', 'LOST', 'DISPOSED')),
    assigned_to VARCHAR(150) NOT NULL DEFAULT '',
    department VARCHAR(100) NOT NULL DEFAULT '',
    assigned_on DATE,
    notes VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS inv_assets_unique_tag ON inv_assets (institution_id, LOWER(asset_tag));
CREATE INDEX IF NOT EXISTS inv_assets_by_status ON inv_assets (institution_id, status);

-- Everything that happened to an asset: assigned, returned, repaired, moved, disposed.
CREATE TABLE IF NOT EXISTS inv_asset_events (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    asset_id VARCHAR(64) NOT NULL REFERENCES inv_assets(id) ON DELETE CASCADE,
    action VARCHAR(12) NOT NULL,
    detail VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inv_asset_events_by_asset ON inv_asset_events (asset_id, created_at DESC);

-- Batches and expiry. An item that tracks batches keeps every unit in a batch, so the batches
-- of an item in a store always add up to its balance there.
ALTER TABLE inv_items ADD COLUMN IF NOT EXISTS track_batches BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS inv_batches (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES inv_items(id) DEFERRABLE INITIALLY DEFERRED,
    store_id VARCHAR(64) NOT NULL REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    batch_no VARCHAR(60) NOT NULL,
    expires_on DATE,
    quantity NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (item_id, store_id, batch_no)
);
CREATE INDEX IF NOT EXISTS inv_batches_by_expiry ON inv_batches (institution_id, expires_on) WHERE quantity > 0;
ALTER TABLE inv_movements ADD COLUMN IF NOT EXISTS batch_id VARCHAR(64) REFERENCES inv_batches(id) DEFERRABLE INITIALLY DEFERRED;

-- Purchasing: suppliers, purchase orders and the goods received against them.
CREATE TABLE IF NOT EXISTS inv_suppliers (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(200) NOT NULL,
    contact_person VARCHAR(150) NOT NULL DEFAULT '',
    phone VARCHAR(30) NOT NULL DEFAULT '',
    email VARCHAR(255) NOT NULL DEFAULT '',
    address VARCHAR(300) NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS inv_suppliers_unique_name ON inv_suppliers (institution_id, LOWER(name));

-- DRAFT -> APPROVED -> PARTIAL -> RECEIVED. A partly received order can be CLOSED short;
-- an order with nothing received yet can be CANCELLED.
CREATE TABLE IF NOT EXISTS inv_purchase_orders (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    po_no VARCHAR(30) NOT NULL,
    supplier_id VARCHAR(64) NOT NULL REFERENCES inv_suppliers(id) DEFERRABLE INITIALLY DEFERRED,
    store_id VARCHAR(64) NOT NULL REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED')),
    ordered_on DATE NOT NULL,
    expected_on DATE,
    note VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    approved_by VARCHAR(255) NOT NULL DEFAULT '',
    approved_at TIMESTAMP WITH TIME ZONE,
    closed_by VARCHAR(255) NOT NULL DEFAULT '',
    closed_at TIMESTAMP WITH TIME ZONE,
    close_note VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inv_purchase_orders_by_status ON inv_purchase_orders (institution_id, status);

CREATE TABLE IF NOT EXISTS inv_po_lines (
    po_id VARCHAR(64) NOT NULL REFERENCES inv_purchase_orders(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES inv_items(id) DEFERRABLE INITIALLY DEFERRED,
    quantity NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(14,4) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    received NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (received >= 0 AND received <= quantity),
    PRIMARY KEY (po_id, item_id)
);
ALTER TABLE inv_movements ADD COLUMN IF NOT EXISTS purchase_order_id VARCHAR(64) REFERENCES inv_purchase_orders(id) DEFERRABLE INITIALLY DEFERRED;

-- Who gets the daily inventory alert email, and how far ahead expiry is warned about.
CREATE TABLE IF NOT EXISTS inv_settings (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    email_alerts BOOLEAN NOT NULL DEFAULT FALSE,
    alert_emails VARCHAR(1000) NOT NULL DEFAULT '',
    expiry_warning_days INTEGER NOT NULL DEFAULT 30 CHECK (expiry_warning_days BETWEEN 1 AND 365),
    last_alert_on DATE
);

-- ----------------------------------------------------------------------
-- One inventory for every kind of organisation: a setup that picks the parts in use,
-- kinds of store, requisitions with approval, kitchen consumption and room assets.
-- Switching a part off only hides it; its data stays.
-- ----------------------------------------------------------------------
ALTER TABLE inv_settings ADD COLUMN IF NOT EXISTS profile VARCHAR(12) NOT NULL DEFAULT 'SCHOOL';
ALTER TABLE inv_settings ADD COLUMN IF NOT EXISTS features TEXT[] NOT NULL DEFAULT ARRAY['PURCHASING', 'BATCHES', 'TRANSFERS', 'ASSETS', 'REQUISITIONS'];

ALTER TABLE inv_stores ADD COLUMN IF NOT EXISTS kind VARCHAR(12) NOT NULL DEFAULT 'STORE';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inv_stores_kind_check') THEN
    ALTER TABLE inv_stores ADD CONSTRAINT inv_stores_kind_check CHECK (kind IN ('STORE', 'WAREHOUSE', 'KITCHEN', 'DEPARTMENT', 'LAB', 'OFFICE', 'OTHER'));
  END IF;
END $$;

-- Kitchen use and wastage are ledger kinds of their own, so they are never mixed up with issues.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inv_movements_kind_check' AND pg_get_constraintdef(oid) LIKE '%WASTAGE%') THEN
    ALTER TABLE inv_movements DROP CONSTRAINT IF EXISTS inv_movements_kind_check;
    ALTER TABLE inv_movements ADD CONSTRAINT inv_movements_kind_check CHECK (kind IN ('OPENING', 'RECEIPT', 'ISSUE', 'RETURN', 'ADJUSTMENT',
      'DAMAGE', 'LOSS', 'TRANSFER_OUT', 'TRANSFER_IN', 'REVERSAL', 'CONSUMPTION', 'WASTAGE'));
  END IF;
END $$;
-- What the stock was used for (Kitchen, Office supplies, Maintenance...), for the expense report.
ALTER TABLE inv_movements ADD COLUMN IF NOT EXISTS expense_category VARCHAR(60) NOT NULL DEFAULT '';
-- Which meal kitchen stock was cooked for: Breakfast, Lunch, Dinner, Snacks.
ALTER TABLE inv_movements ADD COLUMN IF NOT EXISTS meal VARCHAR(12) NOT NULL DEFAULT '';

-- A department, room or person asks for stock; an approver decides how much; the store issues it;
-- the requester confirms it arrived. SUBMITTED -> APPROVED -> PARTIAL -> ISSUED -> RECEIVED.
CREATE TABLE IF NOT EXISTS inv_requisitions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    req_no VARCHAR(30) NOT NULL,
    destination VARCHAR(200) NOT NULL,
    purpose VARCHAR(500) NOT NULL DEFAULT '',
    expense_category VARCHAR(60) NOT NULL DEFAULT '',
    needed_by DATE,
    status VARCHAR(10) NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'PARTIAL', 'ISSUED', 'RECEIVED', 'CLOSED', 'CANCELLED')),
    store_id VARCHAR(64) REFERENCES inv_stores(id) DEFERRABLE INITIALLY DEFERRED,
    requester_id VARCHAR(64) NOT NULL DEFAULT '',
    requested_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(500) NOT NULL DEFAULT '',
    received_by VARCHAR(255) NOT NULL DEFAULT '',
    received_at TIMESTAMP WITH TIME ZONE,
    receive_note VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS inv_requisitions_by_status ON inv_requisitions (institution_id, status);
CREATE INDEX IF NOT EXISTS inv_requisitions_by_requester ON inv_requisitions (institution_id, requester_id);

CREATE TABLE IF NOT EXISTS inv_requisition_lines (
    requisition_id VARCHAR(64) NOT NULL REFERENCES inv_requisitions(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES inv_items(id) DEFERRABLE INITIALLY DEFERRED,
    requested NUMERIC(14,3) NOT NULL CHECK (requested > 0),
    approved NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (approved >= 0 AND approved <= requested),
    issued NUMERIC(14,3) NOT NULL DEFAULT 0 CHECK (issued >= 0 AND issued <= approved),
    PRIMARY KEY (requisition_id, item_id)
);
ALTER TABLE inv_movements ADD COLUMN IF NOT EXISTS requisition_id VARCHAR(64) REFERENCES inv_requisitions(id) DEFERRABLE INITIALLY DEFERRED;

-- Assets can sit in a hostel room, and remember the stock item they were taken from.
ALTER TABLE inv_assets ADD COLUMN IF NOT EXISTS room_id VARCHAR(64) REFERENCES hostel_rooms(id) ON DELETE SET NULL;
ALTER TABLE inv_assets ADD COLUMN IF NOT EXISTS item_id VARCHAR(64) REFERENCES inv_items(id) DEFERRABLE INITIALLY DEFERRED;
CREATE INDEX IF NOT EXISTS inv_assets_by_room ON inv_assets (room_id) WHERE room_id IS NOT NULL;

-- How many meals a kitchen served, when it is counted by hand. Without a count, the hostel
-- meal bookings of that day are used, so cost per meal works either way.
CREATE TABLE IF NOT EXISTS inv_meal_counts (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    store_id VARCHAR(64) NOT NULL REFERENCES inv_stores(id) ON DELETE CASCADE,
    day DATE NOT NULL,
    meal VARCHAR(12) NOT NULL,
    served INTEGER NOT NULL CHECK (served >= 0),
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (store_id, day, meal)
);

-- ---------------------------------------------------------------------------------
-- AI knowledge and support assistant. Every row belongs to one institution and every
-- query filters by it. The assistant only learns from documents an admin uploaded and
-- answers an admin approved; it reads ERP data through a read-only connection.
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_settings (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    timezone VARCHAR(60) NOT NULL DEFAULT 'Asia/Dhaka',
    min_confidence NUMERIC(4,3) NOT NULL DEFAULT 0.6 CHECK (min_confidence > 0 AND min_confidence <= 1),
    admin_email VARCHAR(255) NOT NULL DEFAULT '',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ai_documents (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(120) NOT NULL,
    size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
    content BYTEA NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED', 'PROCESSING', 'READY', 'FAILED')),
    error VARCHAR(1000) NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    chunk_count INTEGER NOT NULL DEFAULT 0,
    char_count INTEGER NOT NULL DEFAULT 0,
    embedded_chunks INTEGER NOT NULL DEFAULT 0,
    uploaded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    processed_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS ai_documents_tenant ON ai_documents (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_documents_queue ON ai_documents (next_attempt_at) WHERE status IN ('QUEUED', 'PROCESSING');

CREATE TABLE IF NOT EXISTS ai_contacts (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    title VARCHAR(150) NOT NULL DEFAULT '',
    phone VARCHAR(30) NOT NULL DEFAULT '',
    email VARCHAR(255) NOT NULL DEFAULT '',
    user_id VARCHAR(64),
    topics TEXT[] NOT NULL DEFAULT '{}',
    channels TEXT[] NOT NULL DEFAULT '{SMS,EMAIL}',
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ai_contacts_tenant ON ai_contacts (institution_id);

CREATE TABLE IF NOT EXISTS ai_questions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    asked_by VARCHAR(64) NOT NULL,
    asker_name VARCHAR(150) NOT NULL DEFAULT '',
    asker_role VARCHAR(50) NOT NULL DEFAULT '',
    question VARCHAR(1000) NOT NULL,
    language VARCHAR(2) NOT NULL DEFAULT 'en',
    kind VARCHAR(12) NOT NULL CHECK (kind IN ('KNOWLEDGE', 'LIVE_DATA', 'ACTION')),
    topic VARCHAR(40) NOT NULL DEFAULT '',
    status VARCHAR(16) NOT NULL CHECK (status IN ('ANSWERED', 'ESCALATED', 'REFUSED', 'NO_DATA', 'ANSWERED_LATER')),
    answer TEXT NOT NULL DEFAULT '',
    answer_source VARCHAR(12) NOT NULL DEFAULT '',
    mode VARCHAR(12) NOT NULL DEFAULT '',
    confidence NUMERIC(4,3),
    sources JSONB NOT NULL DEFAULT '[]',
    feedback VARCHAR(12) CHECK (feedback IN ('HELPFUL', 'NOT_HELPFUL')),
    feedback_note VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    answered_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS ai_questions_tenant ON ai_questions (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_questions_asker ON ai_questions (institution_id, asked_by, created_at DESC);

CREATE TABLE IF NOT EXISTS ai_escalations (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    question_id VARCHAR(64) NOT NULL UNIQUE REFERENCES ai_questions(id) ON DELETE CASCADE,
    contact_id VARCHAR(64) REFERENCES ai_contacts(id) ON DELETE SET NULL,
    contact_name VARCHAR(150) NOT NULL DEFAULT '',
    status VARCHAR(14) NOT NULL CHECK (status IN ('WAITING_ADMIN', 'SENDING', 'SENT', 'FAILED', 'ANSWERED', 'CLOSED')),
    sms_status VARCHAR(16) NOT NULL DEFAULT 'NOT_USED',
    email_status VARCHAR(16) NOT NULL DEFAULT 'NOT_USED',
    call_status VARCHAR(16) NOT NULL DEFAULT 'NOT_USED',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMP WITH TIME ZONE,
    last_error VARCHAR(1000) NOT NULL DEFAULT '',
    reply_nonce VARCHAR(64) NOT NULL DEFAULT '',
    reply_token_hash VARCHAR(64) UNIQUE,
    token_expires_at TIMESTAMP WITH TIME ZONE,
    answer TEXT NOT NULL DEFAULT '',
    answered_by VARCHAR(150) NOT NULL DEFAULT '',
    answered_via VARCHAR(10) NOT NULL DEFAULT '',
    answered_at TIMESTAMP WITH TIME ZONE,
    closed_note VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
ALTER TABLE ai_escalations ADD COLUMN IF NOT EXISTS reply_nonce VARCHAR(64) NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS ai_escalations_tenant ON ai_escalations (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_escalations_retry ON ai_escalations (next_attempt_at) WHERE status IN ('SENDING', 'FAILED');

CREATE TABLE IF NOT EXISTS ai_knowledge (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    question VARCHAR(1000) NOT NULL,
    answer TEXT NOT NULL,
    explanation TEXT NOT NULL DEFAULT '',
    source_question_id VARCHAR(64) REFERENCES ai_questions(id) ON DELETE SET NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RETIRED')),
    approved_by VARCHAR(255) NOT NULL,
    approved_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    retired_by VARCHAR(255) NOT NULL DEFAULT '',
    retired_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS ai_knowledge_tenant ON ai_knowledge (institution_id, approved_at DESC);

CREATE TABLE IF NOT EXISTS ai_reviews (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    question_id VARCHAR(64) NOT NULL REFERENCES ai_questions(id) ON DELETE CASCADE,
    escalation_id VARCHAR(64) UNIQUE REFERENCES ai_escalations(id) ON DELETE CASCADE,
    question VARCHAR(1000) NOT NULL,
    received_answer TEXT NOT NULL,
    answered_by VARCHAR(150) NOT NULL DEFAULT '',
    ai_draft TEXT NOT NULL DEFAULT '',
    final_answer TEXT NOT NULL DEFAULT '',
    explanation TEXT NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    reviewed_by VARCHAR(255) NOT NULL DEFAULT '',
    reviewed_at TIMESTAMP WITH TIME ZONE,
    review_note VARCHAR(500) NOT NULL DEFAULT '',
    knowledge_id VARCHAR(64) REFERENCES ai_knowledge(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ai_reviews_tenant ON ai_reviews (institution_id, status, created_at DESC);

-- Searchable pieces of trusted knowledge: chunks of uploaded documents and approved answers.
-- terms holds the chunk's normalised words for indexed search in any script, Bangla included;
-- embedding is filled only when an embedding provider is configured.
CREATE TABLE IF NOT EXISTS ai_chunks (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    document_id VARCHAR(64) REFERENCES ai_documents(id) ON DELETE CASCADE,
    knowledge_id VARCHAR(64) REFERENCES ai_knowledge(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    content TEXT NOT NULL,
    terms TEXT[] NOT NULL DEFAULT '{}',
    embedding REAL[],
    embedding_model VARCHAR(80) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK ((document_id IS NULL) <> (knowledge_id IS NULL))
);
CREATE INDEX IF NOT EXISTS ai_chunks_tenant ON ai_chunks (institution_id);
CREATE INDEX IF NOT EXISTS ai_chunks_terms ON ai_chunks USING GIN (terms);
CREATE INDEX IF NOT EXISTS ai_chunks_document ON ai_chunks (document_id);
CREATE INDEX IF NOT EXISTS ai_chunks_knowledge ON ai_chunks (knowledge_id);

-- ---------------------------------------------------------------------------------
-- Voice & Message Assistant: call sessions and transcripts. The Voice & Message Assistant
-- Backend (voice-api) writes these directly through its own database role, voice_service.
-- Row Level Security limits that role to the one institution named in app.institution_id,
-- which it sets per transaction, so even a bug in voice-api cannot touch another tenant.
-- The Core ERP (table owner) is not limited by the policy and reads them for the panel.
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS voice_sessions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(150) NOT NULL DEFAULT '',
    channel VARCHAR(10) NOT NULL DEFAULT 'WEB' CHECK (channel IN ('WEB', 'PHONE')),
    status VARCHAR(12) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'ENDED')),
    language VARCHAR(2) NOT NULL DEFAULT '',
    turns INTEGER NOT NULL DEFAULT 0,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    ended_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS voice_sessions_tenant ON voice_sessions (institution_id, started_at DESC);
CREATE INDEX IF NOT EXISTS voice_sessions_user ON voice_sessions (institution_id, user_id, started_at DESC);

CREATE TABLE IF NOT EXISTS voice_turns (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    session_id VARCHAR(64) NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
    speaker VARCHAR(10) NOT NULL CHECK (speaker IN ('CALLER', 'ASSISTANT')),
    text TEXT NOT NULL,
    language VARCHAR(2) NOT NULL DEFAULT '',
    question_id VARCHAR(64),
    audio_ms INTEGER NOT NULL DEFAULT 0,
    processing_ms INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS voice_turns_session ON voice_turns (session_id, created_at);

ALTER TABLE voice_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE voice_turns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS voice_sessions_tenant ON voice_sessions;
CREATE POLICY voice_sessions_tenant ON voice_sessions
    USING (institution_id = current_setting('app.institution_id', true))
    WITH CHECK (institution_id = current_setting('app.institution_id', true));
DROP POLICY IF EXISTS voice_turns_tenant ON voice_turns;
CREATE POLICY voice_turns_tenant ON voice_turns
    USING (institution_id = current_setting('app.institution_id', true))
    WITH CHECK (institution_id = current_setting('app.institution_id', true));

-- Whether a question was typed or spoken in a voice call.
ALTER TABLE ai_questions ADD COLUMN IF NOT EXISTS channel VARCHAR(10) NOT NULL DEFAULT 'TEXT';

-- ---------------------------------------------------------------------------------
-- Module 32 workflow: categories of questions, workload-based assignment, answer versions
-- with review and correction, a timeline per question, leave of responsible persons,
-- internal verification of AI answers, and token usage.
-- ---------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ai_categories (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(80) NOT NULL,
    description VARCHAR(300) NOT NULL DEFAULT '',
    keywords TEXT[] NOT NULL DEFAULT '{}',
    deadline_hours INTEGER CHECK (deadline_hours BETWEEN 1 AND 2160),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_categories_name ON ai_categories (institution_id, LOWER(name));

-- A responsible person handles the categories listed here, up to capacity open questions at once.
ALTER TABLE ai_contacts ADD COLUMN IF NOT EXISTS category_ids TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE ai_contacts ADD COLUMN IF NOT EXISTS capacity INTEGER CHECK (capacity IS NULL OR capacity BETWEEN 1 AND 1000);
ALTER TABLE ai_contacts ADD COLUMN IF NOT EXISTS last_assigned_at TIMESTAMP WITH TIME ZONE;
CREATE INDEX IF NOT EXISTS ai_contacts_user ON ai_contacts (institution_id, user_id);
CREATE INDEX IF NOT EXISTS ai_escalations_contact_open ON ai_escalations (contact_id) WHERE status IN ('WAITING_ADMIN', 'SENDING', 'SENT', 'FAILED');

ALTER TABLE ai_escalations ADD COLUMN IF NOT EXISTS category_id VARCHAR(64) REFERENCES ai_categories(id) ON DELETE SET NULL;
ALTER TABLE ai_escalations ADD COLUMN IF NOT EXISTS assignment_id VARCHAR(64);
ALTER TABLE ai_escalations ADD COLUMN IF NOT EXISTS due_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE ai_escalations ADD COLUMN IF NOT EXISTS correction_round INTEGER NOT NULL DEFAULT 0;
-- UNANSWERED: the AI could not answer. VERIFICATION: a reviewer marked an AI answer wrong.
ALTER TABLE ai_escalations ADD COLUMN IF NOT EXISTS source VARCHAR(12) NOT NULL DEFAULT 'UNANSWERED';
ALTER TABLE ai_escalations ADD COLUMN IF NOT EXISTS context_note VARCHAR(1000) NOT NULL DEFAULT '';

-- Who held a question and when. At most one open assignment per question.
CREATE TABLE IF NOT EXISTS ai_assignments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    escalation_id VARCHAR(64) NOT NULL REFERENCES ai_escalations(id) ON DELETE CASCADE,
    contact_id VARCHAR(64) REFERENCES ai_contacts(id) ON DELETE SET NULL,
    contact_name VARCHAR(150) NOT NULL DEFAULT '',
    user_id VARCHAR(64),
    method VARCHAR(12) NOT NULL CHECK (method IN ('AUTO', 'MANUAL', 'CORRECTION', 'LEAVE')),
    assigned_by VARCHAR(255) NOT NULL DEFAULT '',
    reason VARCHAR(500) NOT NULL DEFAULT '',
    assigned_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp(),
    started_at TIMESTAMP WITH TIME ZONE,
    submitted_at TIMESTAMP WITH TIME ZONE,
    ended_at TIMESTAMP WITH TIME ZONE,
    end_reason VARCHAR(20) NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS ai_assignments_open ON ai_assignments (escalation_id) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS ai_assignments_escalation ON ai_assignments (escalation_id, assigned_at);
CREATE INDEX IF NOT EXISTS ai_assignments_user ON ai_assignments (institution_id, user_id, assigned_at DESC);
CREATE INDEX IF NOT EXISTS ai_assignments_contact_open ON ai_assignments (contact_id) WHERE ended_at IS NULL;

-- Every answer submitted for a question. Never overwritten: an edit or a correction is a new version.
CREATE TABLE IF NOT EXISTS ai_answer_versions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    escalation_id VARCHAR(64) NOT NULL REFERENCES ai_escalations(id) ON DELETE CASCADE,
    assignment_id VARCHAR(64) REFERENCES ai_assignments(id) ON DELETE SET NULL,
    version INTEGER NOT NULL,
    answer TEXT NOT NULL,
    submitted_by_user VARCHAR(64),
    submitted_by VARCHAR(150) NOT NULL DEFAULT '',
    via VARCHAR(10) NOT NULL DEFAULT 'PANEL',
    submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp(),
    decision VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (decision IN ('PENDING', 'APPROVED', 'CORRECTION', 'REJECTED', 'SUPERSEDED')),
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_by_user VARCHAR(64),
    decided_at TIMESTAMP WITH TIME ZONE,
    comment VARCHAR(2000) NOT NULL DEFAULT '',
    UNIQUE (escalation_id, version)
);
CREATE INDEX IF NOT EXISTS ai_answer_versions_user ON ai_answer_versions (institution_id, submitted_by_user, submitted_at DESC);

-- The timeline of each forwarded question. Only people connected to the question may read it.
CREATE TABLE IF NOT EXISTS ai_workflow_events (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    escalation_id VARCHAR(64) NOT NULL REFERENCES ai_escalations(id) ON DELETE CASCADE,
    question_id VARCHAR(64) NOT NULL,
    action VARCHAR(30) NOT NULL,
    actor_user_id VARCHAR(64),
    actor_name VARCHAR(255) NOT NULL DEFAULT '',
    from_user_id VARCHAR(64),
    from_name VARCHAR(150) NOT NULL DEFAULT '',
    to_user_id VARCHAR(64),
    to_name VARCHAR(150) NOT NULL DEFAULT '',
    version INTEGER,
    comment VARCHAR(2000) NOT NULL DEFAULT '',
    stage VARCHAR(20) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ai_workflow_events_escalation ON ai_workflow_events (escalation_id, created_at);
CREATE INDEX IF NOT EXISTS ai_workflow_events_tenant ON ai_workflow_events (institution_id, created_at DESC);

-- A returned answer waits for its correction; it is not pending review.
ALTER TABLE ai_reviews DROP CONSTRAINT IF EXISTS ai_reviews_status_check;
ALTER TABLE ai_reviews ADD CONSTRAINT ai_reviews_status_check CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED'));

-- Leave of responsible persons: from everything, or from some categories only.
CREATE TABLE IF NOT EXISTS ai_leaves (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(150) NOT NULL DEFAULT '',
    title VARCHAR(150) NOT NULL,
    reason VARCHAR(1000) NOT NULL,
    leave_type VARCHAR(20) NOT NULL CHECK (leave_type IN ('CASUAL', 'SICK', 'ANNUAL', 'OFFICIAL', 'OTHER')),
    scope VARCHAR(10) NOT NULL CHECK (scope IN ('FULL', 'CATEGORY')),
    category_ids TEXT[] NOT NULL DEFAULT '{}',
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    comments VARCHAR(1000) NOT NULL DEFAULT '',
    document_name VARCHAR(200) NOT NULL DEFAULT '',
    document_type VARCHAR(100) NOT NULL DEFAULT '',
    document_base64 TEXT,
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    approved_start DATE,
    approved_end DATE,
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_by_user VARCHAR(64),
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(1000) NOT NULL DEFAULT '',
    activated_at TIMESTAMP WITH TIME ZONE,
    expired_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (end_date >= start_date),
    CHECK (approved_end IS NULL OR approved_end >= approved_start)
);
CREATE INDEX IF NOT EXISTS ai_leaves_tenant ON ai_leaves (institution_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_leaves_user ON ai_leaves (institution_id, user_id, status);

CREATE TABLE IF NOT EXISTS ai_leave_events (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    leave_id VARCHAR(64) NOT NULL REFERENCES ai_leaves(id) ON DELETE CASCADE,
    action VARCHAR(20) NOT NULL,
    actor VARCHAR(255) NOT NULL DEFAULT '',
    note VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ai_leave_events_leave ON ai_leave_events (leave_id, created_at);

-- What happens to a person's open questions when their leave starts, and the default deadline.
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS leave_policy VARCHAR(10) NOT NULL DEFAULT 'REASSIGN';
ALTER TABLE ai_settings ADD COLUMN IF NOT EXISTS default_deadline_hours INTEGER;

-- Internal check of AI answers by authorised staff. Never shown to the person who asked.
CREATE TABLE IF NOT EXISTS ai_verifications (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    question_id VARCHAR(64) NOT NULL REFERENCES ai_questions(id) ON DELETE CASCADE,
    verdict VARCHAR(3) NOT NULL CHECK (verdict IN ('YES', 'NO')),
    comment VARCHAR(2000) NOT NULL DEFAULT '',
    ai_answer TEXT NOT NULL DEFAULT '',
    verified_by_user VARCHAR(64) NOT NULL,
    verified_by VARCHAR(255) NOT NULL DEFAULT '',
    escalation_id VARCHAR(64) REFERENCES ai_escalations(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS ai_verifications_question ON ai_verifications (question_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_verifications_tenant ON ai_verifications (institution_id, created_at DESC);

-- Tokens each AI operation used, for the institution's and the platform's usage reports.
CREATE TABLE IF NOT EXISTS ai_token_usage (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64),
    user_role VARCHAR(64) NOT NULL DEFAULT '',
    operation VARCHAR(20) NOT NULL,
    model VARCHAR(80) NOT NULL DEFAULT '',
    input_tokens INTEGER NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
    output_tokens INTEGER NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
    question_id VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ai_token_usage_tenant ON ai_token_usage (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ai_token_usage_time ON ai_token_usage (created_at);

-- How long the assistant took to answer, for service performance.
ALTER TABLE ai_questions ADD COLUMN IF NOT EXISTS latency_ms INTEGER;

-- ---------------------------------------------------------------------------------
-- Application Management: every application (leave of a responsible person first) with a
-- reference number, a step-by-step flow of signatures and approvals ending in the decision,
-- and a timeline. Other modules own what an application is about; this owns its flow.
-- ---------------------------------------------------------------------------------
-- The flow an application type follows, set by the institution. steps is a list of
-- { "kind": "SIGNATURE" | "APPROVAL", "label": text, "targetType": "USER" | "ROLE", "target": id }.
CREATE TABLE IF NOT EXISTS app_flows (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    application_type VARCHAR(40) NOT NULL,
    steps JSONB NOT NULL DEFAULT '[]',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, application_type)
);

CREATE TABLE IF NOT EXISTS app_applications (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reference_no VARCHAR(30) NOT NULL,
    application_type VARCHAR(40) NOT NULL,
    title VARCHAR(200) NOT NULL,
    summary VARCHAR(2000) NOT NULL DEFAULT '',
    details JSONB NOT NULL DEFAULT '[]',
    applicant_user_id VARCHAR(64) NOT NULL,
    applicant_name VARCHAR(150) NOT NULL DEFAULT '',
    status VARCHAR(12) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'APPROVED', 'REJECTED', 'CANCELLED')),
    source_module VARCHAR(40) NOT NULL,
    source_id VARCHAR(64) NOT NULL,
    decision_permission VARCHAR(150) NOT NULL,
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, reference_no),
    UNIQUE (source_module, source_id)
);
CREATE INDEX IF NOT EXISTS app_applications_tenant ON app_applications (institution_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS app_applications_applicant ON app_applications (institution_id, applicant_user_id, created_at DESC);

-- The steps of one application, in order. Exactly one step is PENDING while it is in progress;
-- the DECISION step is always last and opens when every step before it is done.
CREATE TABLE IF NOT EXISTS app_steps (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    application_id VARCHAR(64) NOT NULL REFERENCES app_applications(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('SIGNATURE', 'APPROVAL', 'DECISION')),
    label VARCHAR(150) NOT NULL DEFAULT '',
    target_type VARCHAR(10) NOT NULL CHECK (target_type IN ('USER', 'ROLE', 'PERMISSION')),
    target VARCHAR(150) NOT NULL,
    target_name VARCHAR(150) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'PENDING', 'SIGNED', 'APPROVED', 'DECLINED', 'SKIPPED', 'REJECTED', 'CANCELLED')),
    added_by VARCHAR(255) NOT NULL DEFAULT '',
    note VARCHAR(1000) NOT NULL DEFAULT '',
    requested_at TIMESTAMP WITH TIME ZONE,
    acted_by_user VARCHAR(64),
    acted_by_name VARCHAR(150) NOT NULL DEFAULT '',
    acted_at TIMESTAMP WITH TIME ZONE,
    comment VARCHAR(1000) NOT NULL DEFAULT '',
    signature_kind VARCHAR(6) CHECK (signature_kind IN ('DRAWN', 'TYPED')),
    signature_data TEXT,
    signature_hash VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (application_id, position)
);
CREATE INDEX IF NOT EXISTS app_steps_pending ON app_steps (institution_id, target_type, target) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS app_events (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    application_id VARCHAR(64) NOT NULL REFERENCES app_applications(id) ON DELETE CASCADE,
    action VARCHAR(30) NOT NULL,
    actor_user_id VARCHAR(64),
    actor_name VARCHAR(255) NOT NULL DEFAULT '',
    step_id VARCHAR(64),
    comment VARCHAR(1000) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS app_events_application ON app_events (application_id, created_at);

-- A responsible person's leave is an application.
ALTER TABLE ai_leaves ADD COLUMN IF NOT EXISTS application_id VARCHAR(64) REFERENCES app_applications(id) ON DELETE SET NULL;

-- Leave of students, applied for by the student or a linked guardian in the portal. Each one is
-- an application (STUDENT_LEAVE) that goes through the institution's flow.
CREATE TABLE IF NOT EXISTS student_leaves (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    student_no VARCHAR(64) NOT NULL,
    student_name VARCHAR(150) NOT NULL DEFAULT '',
    applied_by_user VARCHAR(64) NOT NULL,
    applied_by_name VARCHAR(150) NOT NULL DEFAULT '',
    applied_by_role VARCHAR(10) NOT NULL CHECK (applied_by_role IN ('STUDENT', 'GUARDIAN')),
    leave_type VARCHAR(12) NOT NULL CHECK (leave_type IN ('SICK', 'FAMILY', 'PERSONAL', 'RELIGIOUS', 'OTHER')),
    from_date DATE NOT NULL,
    to_date DATE NOT NULL,
    days INTEGER NOT NULL CHECK (days > 0),
    reason VARCHAR(1000) NOT NULL,
    document_name VARCHAR(200) NOT NULL DEFAULT '',
    document_type VARCHAR(100) NOT NULL DEFAULT '',
    document_base64 TEXT,
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
    approved_from DATE,
    approved_to DATE,
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(1000) NOT NULL DEFAULT '',
    application_id VARCHAR(64) REFERENCES app_applications(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (to_date >= from_date),
    CHECK (approved_to IS NULL OR approved_to >= approved_from)
);
CREATE INDEX IF NOT EXISTS student_leaves_student ON student_leaves (institution_id, LOWER(student_no), from_date DESC);

-- Staff and teacher leave (HR) is an application too (HR_LEAVE).
ALTER TABLE hr_leave_requests ADD COLUMN IF NOT EXISTS application_id VARCHAR(64) REFERENCES app_applications(id) ON DELETE SET NULL;

-- Student requests in Application Management: transcript, certificate, ID card, hostel seat,
-- scholarship and grievance. The student (or a guardian) applies in the portal; each is an
-- application with its own flow, and once approved the office marks it issued or done.
CREATE TABLE IF NOT EXISTS student_requests (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('TRANSCRIPT', 'CERTIFICATE', 'ID_CARD', 'HOSTEL_SEAT', 'SCHOLARSHIP', 'GRIEVANCE')),
    student_no VARCHAR(64) NOT NULL,
    student_name VARCHAR(150) NOT NULL DEFAULT '',
    applied_by_user VARCHAR(64) NOT NULL,
    applied_by_name VARCHAR(150) NOT NULL DEFAULT '',
    applied_by_role VARCHAR(10) NOT NULL CHECK (applied_by_role IN ('STUDENT', 'GUARDIAN')),
    title VARCHAR(200) NOT NULL,
    answers JSONB NOT NULL DEFAULT '{}',
    document_name VARCHAR(200) NOT NULL DEFAULT '',
    document_type VARCHAR(100) NOT NULL DEFAULT '',
    document_base64 TEXT,
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED')),
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(1000) NOT NULL DEFAULT '',
    completed_by VARCHAR(255) NOT NULL DEFAULT '',
    completed_at TIMESTAMP WITH TIME ZONE,
    completion_note VARCHAR(1000) NOT NULL DEFAULT '',
    application_id VARCHAR(64) REFERENCES app_applications(id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS student_requests_student ON student_requests (institution_id, LOWER(student_no), created_at DESC);
CREATE INDEX IF NOT EXISTS student_requests_kind ON student_requests (institution_id, kind, created_at DESC);

-- Email to whoever a step now waits for, and to the applicant once it is decided; sent by a
-- background job, so these mark what has gone out.
-- What was already waiting or decided before notifications existed is not emailed now.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'app_steps' AND column_name = 'notified_at') THEN
        ALTER TABLE app_steps ADD COLUMN notified_at TIMESTAMP WITH TIME ZONE;
        UPDATE app_steps SET notified_at = NOW() WHERE status <> 'WAITING';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'app_applications' AND column_name = 'applicant_notified_at') THEN
        ALTER TABLE app_applications ADD COLUMN applicant_notified_at TIMESTAMP WITH TIME ZONE;
        UPDATE app_applications SET applicant_notified_at = NOW() WHERE status <> 'IN_PROGRESS';
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS app_steps_to_notify ON app_steps (requested_at) WHERE status = 'PENDING' AND notified_at IS NULL;

-- An approved hostel seat request opens a hostel application (allocation) for the warden; a
-- scholarship's award is recorded with the waivers it put on the student's invoices.
ALTER TABLE student_requests ADD COLUMN IF NOT EXISTS hostel_allocation_id VARCHAR(64);
ALTER TABLE student_requests ADD COLUMN IF NOT EXISTS award JSONB;

-- =========================================================================
-- Student identity registry (Module 03). One lifelong identity per person, shared by every
-- institution; acad_students is that person's enrollment at one institution. The permanent
-- Student ID (student_uid) is issued once the identity is verified and never changes.
-- An identity outlives its enrollments, so it does not belong to any one tenant.
-- =========================================================================
CREATE TABLE IF NOT EXISTS student_identities (
    id VARCHAR(64) PRIMARY KEY,
    student_uid VARCHAR(24) UNIQUE,
    name_en VARCHAR(150) NOT NULL,
    name_bn VARCHAR(150) NOT NULL DEFAULT '',
    date_of_birth DATE,
    gender VARCHAR(10) NOT NULL DEFAULT '',
    birth_reg_no VARCHAR(17),
    nid VARCHAR(17),
    blood_group VARCHAR(3) NOT NULL DEFAULT '',
    nationality VARCHAR(60) NOT NULL DEFAULT '',
    religion VARCHAR(40) NOT NULL DEFAULT '',
    present_address VARCHAR(500) NOT NULL DEFAULT '',
    permanent_address VARCHAR(500) NOT NULL DEFAULT '',
    phone VARCHAR(30),
    email VARCHAR(255),
    father JSONB NOT NULL DEFAULT '{}',
    mother JSONB NOT NULL DEFAULT '{}',
    emergency_contact JSONB NOT NULL DEFAULT '{}',
    medical_notes VARCHAR(2000) NOT NULL DEFAULT '',
    special_needs VARCHAR(2000) NOT NULL DEFAULT '',
    status VARCHAR(12) NOT NULL DEFAULT 'UNVERIFIED' CHECK (status IN ('UNVERIFIED', 'VERIFIED')),
    verified_at TIMESTAMP WITH TIME ZONE,
    verified_by VARCHAR(255) NOT NULL DEFAULT '',
    verified_institution_id VARCHAR(64),
    created_institution_id VARCHAR(64),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (status = 'UNVERIFIED' OR student_uid IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS student_identities_birth_reg ON student_identities (birth_reg_no) WHERE birth_reg_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS student_identities_nid ON student_identities (nid) WHERE nid IS NOT NULL;
CREATE INDEX IF NOT EXISTS student_identities_dob ON student_identities (date_of_birth);

-- The enrollment side: roll number, earlier schooling and the institution's own extra fields.
ALTER TABLE acad_students ADD COLUMN IF NOT EXISTS identity_id VARCHAR(64) REFERENCES student_identities(id);
ALTER TABLE acad_students ADD COLUMN IF NOT EXISTS roll_no VARCHAR(20) NOT NULL DEFAULT '';
ALTER TABLE acad_students ADD COLUMN IF NOT EXISTS previous_education JSONB NOT NULL DEFAULT '[]';
ALTER TABLE acad_students ADD COLUMN IF NOT EXISTS custom_answers JSONB NOT NULL DEFAULT '{}';
ALTER TABLE acad_students ADD COLUMN IF NOT EXISTS custom_form_version INTEGER;
CREATE INDEX IF NOT EXISTS acad_students_identity ON acad_students (identity_id);

-- Every student admitted before the registry gets an unverified identity from their record.
INSERT INTO student_identities (id, name_en, date_of_birth, gender, present_address, phone, email, created_institution_id, created_by, created_at)
SELECT 'sid-' || st.id, st.full_name, st.date_of_birth, st.gender, st.address, st.phone, st.email, st.institution_id, st.created_by, st.created_at
FROM acad_students st WHERE st.identity_id IS NULL
ON CONFLICT (id) DO NOTHING;
UPDATE acad_students SET identity_id = 'sid-' || id WHERE identity_id IS NULL;

-- Photos and admission papers. A photo type keeps one file; papers can be many.
CREATE TABLE IF NOT EXISTS student_documents (
    id VARCHAR(64) PRIMARY KEY,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    document_type VARCHAR(30) NOT NULL,
    title VARCHAR(150) NOT NULL DEFAULT '',
    file_name VARCHAR(200) NOT NULL,
    mime_type VARCHAR(50) NOT NULL,
    size_bytes INTEGER NOT NULL,
    content BYTEA NOT NULL,
    uploaded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS student_documents_identity ON student_documents (identity_id, document_type);
CREATE UNIQUE INDEX IF NOT EXISTS student_documents_one_photo ON student_documents (identity_id, document_type)
    WHERE document_type IN ('STUDENT_PHOTO', 'FATHER_PHOTO', 'MOTHER_PHOTO');

-- Who did what to an identity, and who looked at its sensitive details, from any institution.
CREATE TABLE IF NOT EXISTS student_identity_events (
    id VARCHAR(64) PRIMARY KEY,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    actor_id VARCHAR(64) NOT NULL DEFAULT '',
    actor_email VARCHAR(255) NOT NULL DEFAULT '',
    action VARCHAR(30) NOT NULL,
    detail VARCHAR(2000) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS student_identity_events_by_identity ON student_identity_events (identity_id, created_at DESC);

-- Each institution decides which admission fields are required, optional or not asked; its own
-- extra fields live in a form-builder form (purpose STUDENT_ADMISSION).
CREATE TABLE IF NOT EXISTS student_admission_settings (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    fields JSONB NOT NULL DEFAULT '{}',
    custom_form_id VARCHAR(64) REFERENCES erp_forms(id) ON DELETE SET NULL,
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'erp_forms_purpose_check' AND pg_get_constraintdef(oid) LIKE '%STUDENT_ADMISSION%') THEN
        ALTER TABLE erp_forms DROP CONSTRAINT IF EXISTS erp_forms_purpose_check;
        ALTER TABLE erp_forms ADD CONSTRAINT erp_forms_purpose_check CHECK (purpose IN ('GENERAL', 'USER_PROFILE', 'FEATURE', 'STUDENT_ADMISSION'));
    END IF;
END $$;

-- =========================================================================
-- Module 03, phase 2: class-wise history and promotion. Every placement of a student in a
-- section is a row that is closed, never edited, when the student moves on; the closing row keeps
-- the term's GPA, attendance and course results as they were.
-- =========================================================================
CREATE TABLE IF NOT EXISTS acad_student_terms (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    identity_id VARCHAR(64),
    section_id VARCHAR(64) NOT NULL REFERENCES acad_sections(id),
    program_id VARCHAR(64) NOT NULL REFERENCES acad_programs(id),
    session_id VARCHAR(64) NOT NULL REFERENCES acad_sessions(id),
    term_no INTEGER NOT NULL,
    roll_no VARCHAR(20) NOT NULL DEFAULT '',
    started_on DATE NOT NULL DEFAULT CURRENT_DATE,
    ended_on DATE,
    how_started VARCHAR(12) NOT NULL DEFAULT 'ADMITTED' CHECK (how_started IN ('ADMITTED', 'PROMOTED', 'CONDITIONAL', 'REPEATING', 'MOVED', 'READMITTED')),
    outcome VARCHAR(12) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (outcome IN ('IN_PROGRESS', 'PROMOTED', 'CONDITIONAL', 'DETAINED', 'GRADUATED', 'MOVED', 'LEFT')),
    gpa NUMERIC(4,2),
    attendance_percent NUMERIC(5,2),
    failed_courses INTEGER,
    results JSONB NOT NULL DEFAULT '[]',
    note VARCHAR(500) NOT NULL DEFAULT '',
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS acad_student_terms_one_open ON acad_student_terms (student_id) WHERE outcome = 'IN_PROGRESS';
CREATE INDEX IF NOT EXISTS acad_student_terms_by_student ON acad_student_terms (student_id, started_on);
CREATE INDEX IF NOT EXISTS acad_student_terms_by_section ON acad_student_terms (section_id);

-- Students already placed get their current placement as the first row.
INSERT INTO acad_student_terms (id, institution_id, student_id, identity_id, section_id, program_id, session_id, term_no, roll_no, started_on, outcome, ended_on)
SELECT 'term-' || st.id, st.institution_id, st.id, st.identity_id, s.id, s.program_id, s.session_id, s.term_no, st.roll_no, st.admission_date,
       CASE WHEN st.status IN ('ACTIVE', 'SUSPENDED') THEN 'IN_PROGRESS' WHEN st.status = 'GRADUATED' THEN 'GRADUATED' ELSE 'LEFT' END,
       CASE WHEN st.status IN ('ACTIVE', 'SUSPENDED') THEN NULL ELSE st.updated_at::date END
FROM acad_students st JOIN acad_sections s ON s.id = st.section_id
WHERE NOT EXISTS (SELECT 1 FROM acad_student_terms t WHERE t.student_id = st.id)
ON CONFLICT (id) DO NOTHING;

-- The lifecycle: transferred out (phase 3) and alumni after graduating.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'acad_students_status_check' AND pg_get_constraintdef(oid) LIKE '%ALUMNI%') THEN
        ALTER TABLE acad_students DROP CONSTRAINT IF EXISTS acad_students_status_check;
        ALTER TABLE acad_students ALTER COLUMN status TYPE VARCHAR(12);
        ALTER TABLE acad_students ADD CONSTRAINT acad_students_status_check CHECK (status IN ('ACTIVE', 'SUSPENDED', 'GRADUATED', 'DROPPED', 'TRANSFERRED', 'ALUMNI'));
    END IF;
END $$;

-- Promotion rules: the institution's default (program_key '') and, if wanted, one per program.
CREATE TABLE IF NOT EXISTS acad_promotion_rules (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    program_key VARCHAR(64) NOT NULL DEFAULT '',
    min_attendance NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (min_attendance BETWEEN 0 AND 100),
    min_gpa NUMERIC(4,2),
    max_failed_to_promote INTEGER NOT NULL DEFAULT 0 CHECK (max_failed_to_promote >= 0),
    max_failed_conditional INTEGER NOT NULL DEFAULT 0 CHECK (max_failed_conditional >= 0),
    require_published BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, program_key)
);

-- =========================================================================
-- Module 03, phase 3: transfer between institutions. The old institution releases the student
-- (an application with its signature flow), issues a transfer certificate and, for the family,
-- a one-time transfer code. Another institution sees the record only with a grant: by that code,
-- or by the old institution approving its request. It then admits the same identity.
-- =========================================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'acad_student_terms_outcome_check' AND pg_get_constraintdef(oid) LIKE '%TRANSFERRED%') THEN
        ALTER TABLE acad_student_terms DROP CONSTRAINT IF EXISTS acad_student_terms_outcome_check;
        ALTER TABLE acad_student_terms ADD CONSTRAINT acad_student_terms_outcome_check
            CHECK (outcome IN ('IN_PROGRESS', 'PROMOTED', 'CONDITIONAL', 'DETAINED', 'GRADUATED', 'MOVED', 'LEFT', 'TRANSFERRED'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'acad_student_terms_how_started_check' AND pg_get_constraintdef(oid) LIKE '%TRANSFERRED_IN%') THEN
        ALTER TABLE acad_student_terms DROP CONSTRAINT IF EXISTS acad_student_terms_how_started_check;
        ALTER TABLE acad_student_terms ALTER COLUMN how_started TYPE VARCHAR(16);
        ALTER TABLE acad_student_terms ADD CONSTRAINT acad_student_terms_how_started_check
            CHECK (how_started IN ('ADMITTED', 'PROMOTED', 'CONDITIONAL', 'REPEATING', 'MOVED', 'READMITTED', 'TRANSFERRED_IN'));
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS student_transfers (
    id VARCHAR(64) PRIMARY KEY,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    from_institution_id VARCHAR(64) NOT NULL,
    from_student_id VARCHAR(64),
    student_no VARCHAR(40) NOT NULL DEFAULT '',
    student_name VARCHAR(150) NOT NULL DEFAULT '',
    reason VARCHAR(500) NOT NULL,
    destination VARCHAR(200) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'RELEASED', 'REJECTED', 'CANCELLED', 'COMPLETED')),
    application_id VARCHAR(64),
    requested_by VARCHAR(255) NOT NULL DEFAULT '',
    released_by VARCHAR(255) NOT NULL DEFAULT '',
    released_at TIMESTAMP WITH TIME ZONE,
    tc_number VARCHAR(30),
    tc_document_id VARCHAR(64),
    code_hash VARCHAR(64),
    code_issued_at TIMESTAMP WITH TIME ZONE,
    code_expires_at TIMESTAMP WITH TIME ZONE,
    code_used_at TIMESTAMP WITH TIME ZONE,
    to_institution_id VARCHAR(64),
    joined_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS student_transfers_one_open ON student_transfers (identity_id) WHERE status IN ('PENDING', 'RELEASED');
CREATE INDEX IF NOT EXISTS student_transfers_by_institution ON student_transfers (from_institution_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS student_transfers_tc_number ON student_transfers (from_institution_id, tc_number) WHERE tc_number IS NOT NULL;

-- Another institution asking to see a student's record, decided by the institution holding it.
CREATE TABLE IF NOT EXISTS student_access_requests (
    id VARCHAR(64) PRIMARY KEY,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    holder_institution_id VARCHAR(64) NOT NULL,
    requester_institution_id VARCHAR(64) NOT NULL,
    requested_by VARCHAR(255) NOT NULL DEFAULT '',
    note VARCHAR(500) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN')),
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS student_access_requests_one_pending ON student_access_requests (identity_id, requester_institution_id) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS student_access_requests_holder ON student_access_requests (holder_institution_id, status, created_at DESC);

-- Which institutions may see an identity's record beyond their own enrollment.
CREATE TABLE IF NOT EXISTS student_access_grants (
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    granted_via VARCHAR(16) NOT NULL CHECK (granted_via IN ('TRANSFER_CODE', 'APPROVAL')),
    granted_by VARCHAR(255) NOT NULL DEFAULT '',
    granted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (identity_id, institution_id)
);

-- =========================================================================
-- Module 03, phase 4: lifelong health record. It belongs to the identity, so it follows the
-- student to every institution; each entry keeps where and by whom it was recorded.
-- =========================================================================
CREATE TABLE IF NOT EXISTS student_health_profiles (
    identity_id VARCHAR(64) PRIMARY KEY REFERENCES student_identities(id) ON DELETE CASCADE,
    allergies JSONB NOT NULL DEFAULT '[]',
    conditions JSONB NOT NULL DEFAULT '[]',
    medications VARCHAR(1000) NOT NULL DEFAULT '',
    emergency_instructions VARCHAR(1000) NOT NULL DEFAULT '',
    disabilities VARCHAR(1000) NOT NULL DEFAULT '',
    doctor VARCHAR(300) NOT NULL DEFAULT '',
    updated_institution_id VARCHAR(64),
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS student_vaccinations (
    id VARCHAR(64) PRIMARY KEY,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    vaccine VARCHAR(120) NOT NULL,
    dose VARCHAR(40) NOT NULL DEFAULT '',
    given_on DATE NOT NULL,
    given_by VARCHAR(200) NOT NULL DEFAULT '',
    note VARCHAR(500) NOT NULL DEFAULT '',
    recorded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS student_vaccinations_by_identity ON student_vaccinations (identity_id, given_on DESC);

CREATE TABLE IF NOT EXISTS student_health_checkups (
    id VARCHAR(64) PRIMARY KEY,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    checked_on DATE NOT NULL,
    height_cm NUMERIC(5,1),
    weight_kg NUMERIC(5,1),
    vision VARCHAR(40) NOT NULL DEFAULT '',
    blood_pressure VARCHAR(20) NOT NULL DEFAULT '',
    dental VARCHAR(200) NOT NULL DEFAULT '',
    findings VARCHAR(1000) NOT NULL DEFAULT '',
    advice VARCHAR(1000) NOT NULL DEFAULT '',
    checked_by VARCHAR(200) NOT NULL DEFAULT '',
    recorded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS student_health_checkups_by_identity ON student_health_checkups (identity_id, checked_on DESC);

-- =========================================================================
-- Module 03, phase 5: skills, achievements and a public digital CV. The student keeps them
-- (from the portal); an institution may confirm an item, which marks it verified. Changing a
-- verified item makes it self-declared again. The public profile shows only what the student
-- chose, and never birth registration, NID, parents, addresses, phones, health or fees.
-- =========================================================================
CREATE TABLE IF NOT EXISTS student_portfolio_items (
    id VARCHAR(64) PRIMARY KEY,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    kind VARCHAR(12) NOT NULL CHECK (kind IN ('SKILL', 'ACHIEVEMENT', 'EXPERIENCE')),
    category VARCHAR(20) NOT NULL,
    title VARCHAR(150) NOT NULL,
    level VARCHAR(12) NOT NULL DEFAULT '',
    organization VARCHAR(150) NOT NULL DEFAULT '',
    date_from DATE,
    date_to DATE,
    description VARCHAR(2000) NOT NULL DEFAULT '',
    external_reference VARCHAR(300) NOT NULL DEFAULT '',
    is_public BOOLEAN NOT NULL DEFAULT TRUE,
    verification VARCHAR(20) NOT NULL DEFAULT 'SELF_DECLARED' CHECK (verification IN ('SELF_DECLARED', 'INSTITUTION_VERIFIED', 'EXTERNALLY_VERIFIED')),
    verified_by VARCHAR(255) NOT NULL DEFAULT '',
    verified_institution_id VARCHAR(64),
    verified_at TIMESTAMP WITH TIME ZONE,
    verification_note VARCHAR(500) NOT NULL DEFAULT '',
    added_by VARCHAR(255) NOT NULL DEFAULT '',
    added_institution_id VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS student_portfolio_items_by_identity ON student_portfolio_items (identity_id, kind, date_from DESC);

-- Proof for an item: an uploaded file, or a link (GitHub, portfolio, video, result page).
CREATE TABLE IF NOT EXISTS student_portfolio_evidence (
    id VARCHAR(64) PRIMARY KEY,
    item_id VARCHAR(64) NOT NULL REFERENCES student_portfolio_items(id) ON DELETE CASCADE,
    identity_id VARCHAR(64) NOT NULL REFERENCES student_identities(id) ON DELETE CASCADE,
    kind VARCHAR(4) NOT NULL CHECK (kind IN ('FILE', 'LINK')),
    label VARCHAR(150) NOT NULL DEFAULT '',
    url VARCHAR(500),
    file_name VARCHAR(200),
    mime_type VARCHAR(50),
    size_bytes INTEGER,
    content BYTEA,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK ((kind = 'LINK' AND url IS NOT NULL) OR (kind = 'FILE' AND content IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS student_portfolio_evidence_by_item ON student_portfolio_evidence (item_id);

-- The public profile: off, by private link only, or public at /student/<permanent ID>.
CREATE TABLE IF NOT EXISTS student_public_profiles (
    identity_id VARCHAR(64) PRIMARY KEY REFERENCES student_identities(id) ON DELETE CASCADE,
    visibility VARCHAR(8) NOT NULL DEFAULT 'OFF' CHECK (visibility IN ('OFF', 'LINK', 'PUBLIC')),
    share_key VARCHAR(40) NOT NULL,
    headline VARCHAR(150) NOT NULL DEFAULT '',
    about VARCHAR(2000) NOT NULL DEFAULT '',
    contact_email VARCHAR(255) NOT NULL DEFAULT '',
    sections JSONB NOT NULL DEFAULT '{}',
    views INTEGER NOT NULL DEFAULT 0,
    last_viewed_at TIMESTAMP WITH TIME ZONE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- Module 8: Digital Classroom & Learning Hub. Every class (a course taught to a section by a
-- teacher) is a classroom: units of lessons, who may see them, progress, discussion, and AI help
-- from the class's own materials. AI work is done by ai-api; its results are stored here.
-- =========================================================================
CREATE TABLE IF NOT EXISTS cls_units (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    description VARCHAR(2000) NOT NULL DEFAULT '',
    position INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
    publish_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cls_units_by_class ON cls_units (class_id, position);

CREATE TABLE IF NOT EXISTS cls_items (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    unit_id VARCHAR(64) NOT NULL REFERENCES cls_units(id) ON DELETE CASCADE,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('VIDEO', 'FILE', 'LINK', 'TEXT')),
    title VARCHAR(200) NOT NULL,
    description VARCHAR(2000) NOT NULL DEFAULT '',
    url VARCHAR(1000),
    body TEXT,
    file_name VARCHAR(200),
    mime_type VARCHAR(80),
    size_bytes INTEGER,
    content BYTEA,
    minutes INTEGER,
    position INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
    publish_at TIMESTAMP WITH TIME ZONE,
    allow_download BOOLEAN NOT NULL DEFAULT TRUE,
    ai_status VARCHAR(12) NOT NULL DEFAULT 'NONE' CHECK (ai_status IN ('NONE', 'PENDING', 'READY', 'NO_TEXT', 'FAILED')),
    ai_error VARCHAR(500) NOT NULL DEFAULT '',
    ai_attempts INTEGER NOT NULL DEFAULT 0,
    summary JSONB,
    summary_status VARCHAR(10) NOT NULL DEFAULT 'NONE' CHECK (summary_status IN ('NONE', 'PENDING', 'DRAFT', 'PUBLISHED', 'FAILED')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cls_items_by_unit ON cls_items (unit_id, position);
CREATE INDEX IF NOT EXISTS cls_items_ai_pending ON cls_items (updated_at) WHERE ai_status = 'PENDING' OR summary_status = 'PENDING';

-- Other sections that may also see a class (the class's own section always can).
CREATE TABLE IF NOT EXISTS cls_shares (
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    section_id VARCHAR(64) NOT NULL REFERENCES acad_sections(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    added_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (class_id, section_id)
);

CREATE TABLE IF NOT EXISTS cls_progress (
    item_id VARCHAR(64) NOT NULL REFERENCES cls_items(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    class_id VARCHAR(64) NOT NULL,
    opens INTEGER NOT NULL DEFAULT 1,
    first_opened_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_opened_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (item_id, student_id)
);
CREATE INDEX IF NOT EXISTS cls_progress_by_class ON cls_progress (class_id, student_id);

-- Passages of a class's materials, for answering questions from them.
CREATE TABLE IF NOT EXISTS cls_chunks (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES cls_items(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    content TEXT NOT NULL,
    terms TEXT[] NOT NULL DEFAULT '{}',
    embedding REAL[],
    embedding_model VARCHAR(80) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS cls_chunks_by_class ON cls_chunks (class_id);

CREATE TABLE IF NOT EXISTS cls_threads (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    item_id VARCHAR(64) REFERENCES cls_items(id) ON DELETE SET NULL,
    author_user_id VARCHAR(64) NOT NULL,
    author_name VARCHAR(150) NOT NULL DEFAULT '',
    author_role VARCHAR(20) NOT NULL DEFAULT '',
    title VARCHAR(200) NOT NULL,
    body VARCHAR(4000) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED', 'HIDDEN')),
    pinned BOOLEAN NOT NULL DEFAULT FALSE,
    from_ai BOOLEAN NOT NULL DEFAULT FALSE,
    replies INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_activity_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cls_threads_by_class ON cls_threads (class_id, pinned DESC, last_activity_at DESC);

CREATE TABLE IF NOT EXISTS cls_posts (
    id VARCHAR(64) PRIMARY KEY,
    thread_id VARCHAR(64) NOT NULL REFERENCES cls_threads(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    author_user_id VARCHAR(64) NOT NULL,
    author_name VARCHAR(150) NOT NULL DEFAULT '',
    author_role VARCHAR(20) NOT NULL DEFAULT '',
    body VARCHAR(4000) NOT NULL,
    is_answer BOOLEAN NOT NULL DEFAULT FALSE,
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cls_posts_by_thread ON cls_posts (thread_id, created_at);

-- A question to the AI helper: answered from the class's materials, or passed to the teacher.
CREATE TABLE IF NOT EXISTS cls_ai_questions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(150) NOT NULL DEFAULT '',
    student_id VARCHAR(64),
    question VARCHAR(2000) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ANSWERED', 'NOT_FOUND', 'FAILED')),
    answer TEXT NOT NULL DEFAULT '',
    sources JSONB NOT NULL DEFAULT '[]',
    language VARCHAR(4) NOT NULL DEFAULT '',
    thread_id VARCHAR(64) REFERENCES cls_threads(id) ON DELETE SET NULL,
    helpful BOOLEAN,
    attempts INTEGER NOT NULL DEFAULT 0,
    error VARCHAR(500) NOT NULL DEFAULT '',
    took_ms INTEGER,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    answered_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS cls_ai_questions_pending ON cls_ai_questions (created_at) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS cls_ai_questions_by_class ON cls_ai_questions (class_id, created_at DESC);

-- Practice questions made by the AI from a lesson; students see them only after the teacher publishes.
CREATE TABLE IF NOT EXISTS cls_practice_sets (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    item_id VARCHAR(64) REFERENCES cls_items(id) ON DELETE SET NULL,
    title VARCHAR(200) NOT NULL,
    question_count INTEGER NOT NULL DEFAULT 5,
    questions JSONB NOT NULL DEFAULT '[]',
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DRAFT', 'PUBLISHED', 'FAILED')),
    error VARCHAR(500) NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    published_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cls_practice_sets_by_class ON cls_practice_sets (class_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cls_practice_attempts (
    id VARCHAR(64) PRIMARY KEY,
    set_id VARCHAR(64) NOT NULL REFERENCES cls_practice_sets(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL,
    answers JSONB NOT NULL,
    score INTEGER NOT NULL,
    out_of INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cls_practice_attempts_by_set ON cls_practice_attempts (set_id, student_id);

-- When an AI job may be tried again: after a failure it waits longer each time.
ALTER TABLE cls_items ADD COLUMN IF NOT EXISTS ai_next_try_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW();
ALTER TABLE cls_ai_questions ADD COLUMN IF NOT EXISTS next_try_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW();
ALTER TABLE cls_practice_sets ADD COLUMN IF NOT EXISTS next_try_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW();

-- =========================================================================
-- Module 7: Assignment & LMS. Graded work on a class (a course taught to a section): assignments
-- with submissions, rubrics, a question bank and timed quizzes, a gradebook that can send marks
-- to the exam marks sheet, similarity checks, and AI help through ai-api.
-- =========================================================================
CREATE TABLE IF NOT EXISTS lms_rubrics (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    description VARCHAR(1000) NOT NULL DEFAULT '',
    criteria JSONB NOT NULL,
    total_points NUMERIC(8,2) NOT NULL,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_by_user VARCHAR(64) NOT NULL DEFAULT '',
    archived BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lms_assignments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    instructions TEXT NOT NULL DEFAULT '',
    submission_type VARCHAR(8) NOT NULL CHECK (submission_type IN ('FILE', 'TEXT', 'PAPER')),
    max_marks NUMERIC(7,2) NOT NULL CHECK (max_marks > 0),
    opens_at TIMESTAMP WITH TIME ZONE,
    due_at TIMESTAMP WITH TIME ZONE NOT NULL,
    late_until TIMESTAMP WITH TIME ZONE,
    late_penalty NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (late_penalty BETWEEN 0 AND 100),
    allow_resubmit BOOLEAN NOT NULL DEFAULT TRUE,
    rubric_id VARCHAR(64) REFERENCES lms_rubrics(id) ON DELETE SET NULL,
    file_name VARCHAR(200),
    mime_type VARCHAR(80),
    size_bytes INTEGER,
    content BYTEA,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
    similarity_status VARCHAR(10) NOT NULL DEFAULT 'NONE' CHECK (similarity_status IN ('NONE', 'PENDING', 'DONE', 'FAILED')),
    similarity_checked_at TIMESTAMP WITH TIME ZONE,
    announced_at TIMESTAMP WITH TIME ZONE,
    reminded_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lms_assignments_by_class ON lms_assignments (class_id, due_at);

CREATE TABLE IF NOT EXISTS lms_extensions (
    assignment_id VARCHAR(64) NOT NULL REFERENCES lms_assignments(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    due_at TIMESTAMP WITH TIME ZONE NOT NULL,
    reason VARCHAR(500) NOT NULL DEFAULT '',
    granted_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (assignment_id, student_id)
);

CREATE TABLE IF NOT EXISTS lms_submissions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    assignment_id VARCHAR(64) NOT NULL REFERENCES lms_assignments(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    body TEXT,
    submitted_at TIMESTAMP WITH TIME ZONE,
    paper_received_at TIMESTAMP WITH TIME ZONE,
    versions INTEGER NOT NULL DEFAULT 0,
    late_days INTEGER NOT NULL DEFAULT 0,
    status VARCHAR(10) NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'GRADED', 'RETURNED')),
    marks NUMERIC(7,2),
    penalty_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
    final_marks NUMERIC(7,2),
    rubric_scores JSONB,
    feedback TEXT NOT NULL DEFAULT '',
    graded_by VARCHAR(255) NOT NULL DEFAULT '',
    graded_at TIMESTAMP WITH TIME ZONE,
    returned_at TIMESTAMP WITH TIME ZONE,
    text_for_ai TEXT,
    ai_draft JSONB,
    ai_status VARCHAR(10) NOT NULL DEFAULT 'NONE' CHECK (ai_status IN ('NONE', 'PENDING', 'READY', 'FAILED')),
    returned_notified_at TIMESTAMP WITH TIME ZONE,
    UNIQUE (assignment_id, student_id)
);
CREATE INDEX IF NOT EXISTS lms_submissions_by_assignment ON lms_submissions (assignment_id);

CREATE TABLE IF NOT EXISTS lms_submission_files (
    id VARCHAR(64) PRIMARY KEY,
    submission_id VARCHAR(64) NOT NULL REFERENCES lms_submissions(id) ON DELETE CASCADE,
    file_name VARCHAR(200) NOT NULL,
    mime_type VARCHAR(80) NOT NULL,
    size_bytes INTEGER NOT NULL,
    content BYTEA NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lms_submission_files_by_submission ON lms_submission_files (submission_id);

-- Which submissions read alike: shared five-word phrases, and similar meaning (ai-api embeddings).
CREATE TABLE IF NOT EXISTS lms_similarity (
    assignment_id VARCHAR(64) NOT NULL REFERENCES lms_assignments(id) ON DELETE CASCADE,
    submission_id VARCHAR(64) NOT NULL REFERENCES lms_submissions(id) ON DELETE CASCADE,
    other_submission_id VARCHAR(64) NOT NULL REFERENCES lms_submissions(id) ON DELETE CASCADE,
    overlap NUMERIC(5,2) NOT NULL,
    meaning NUMERIC(5,3),
    PRIMARY KEY (submission_id, other_submission_id)
);

-- The question bank belongs to a course, so every section taught that course can use it.
CREATE TABLE IF NOT EXISTS lms_questions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    course_id VARCHAR(64) NOT NULL REFERENCES acad_courses(id) ON DELETE CASCADE,
    type VARCHAR(10) NOT NULL CHECK (type IN ('MCQ', 'TRUE_FALSE', 'SHORT')),
    text VARCHAR(2000) NOT NULL,
    options JSONB NOT NULL DEFAULT '[]',
    answer JSONB,
    explanation VARCHAR(1000) NOT NULL DEFAULT '',
    points NUMERIC(6,2) NOT NULL DEFAULT 1 CHECK (points > 0),
    topic VARCHAR(120) NOT NULL DEFAULT '',
    difficulty VARCHAR(8) NOT NULL DEFAULT 'MEDIUM' CHECK (difficulty IN ('EASY', 'MEDIUM', 'HARD')),
    source VARCHAR(8) NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'AI')),
    status VARCHAR(8) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVIEW', 'ARCHIVED')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lms_questions_by_course ON lms_questions (course_id, status);

CREATE TABLE IF NOT EXISTS lms_quizzes (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    instructions VARCHAR(4000) NOT NULL DEFAULT '',
    opens_at TIMESTAMP WITH TIME ZONE NOT NULL,
    closes_at TIMESTAMP WITH TIME ZONE NOT NULL,
    minutes INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 300),
    attempts_allowed INTEGER NOT NULL DEFAULT 1 CHECK (attempts_allowed BETWEEN 1 AND 5),
    shuffle BOOLEAN NOT NULL DEFAULT TRUE,
    show_answers VARCHAR(14) NOT NULL DEFAULT 'AFTER_CLOSE' CHECK (show_answers IN ('AFTER_SUBMIT', 'AFTER_CLOSE', 'NEVER')),
    question_ids JSONB NOT NULL DEFAULT '[]',
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED')),
    announced_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (closes_at > opens_at)
);
CREATE INDEX IF NOT EXISTS lms_quizzes_by_class ON lms_quizzes (class_id, opens_at);

-- The questions as they were when the quiz was published; later edits to the bank do not change them.
CREATE TABLE IF NOT EXISTS lms_quiz_questions (
    quiz_id VARCHAR(64) NOT NULL REFERENCES lms_quizzes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    question_id VARCHAR(64),
    question JSONB NOT NULL,
    points NUMERIC(6,2) NOT NULL,
    PRIMARY KEY (quiz_id, position)
);

CREATE TABLE IF NOT EXISTS lms_quiz_attempts (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    quiz_id VARCHAR(64) NOT NULL REFERENCES lms_quizzes(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    question_order JSONB NOT NULL,
    option_orders JSONB NOT NULL DEFAULT '{}',
    answers JSONB NOT NULL DEFAULT '{}',
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    deadline_at TIMESTAMP WITH TIME ZONE NOT NULL,
    submitted_at TIMESTAMP WITH TIME ZONE,
    status VARCHAR(14) NOT NULL DEFAULT 'IN_PROGRESS' CHECK (status IN ('IN_PROGRESS', 'NEEDS_MARKING', 'GRADED')),
    marks JSONB NOT NULL DEFAULT '{}',
    score NUMERIC(8,2),
    out_of NUMERIC(8,2) NOT NULL,
    UNIQUE (quiz_id, student_id, number)
);
CREATE INDEX IF NOT EXISTS lms_quiz_attempts_by_quiz ON lms_quiz_attempts (quiz_id, student_id);

-- AI work for this module, done by ai-api one job at a time: questions for the bank, a feedback
-- draft for a submission, or a similarity check of an assignment.
CREATE TABLE IF NOT EXISTS lms_ai_jobs (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    kind VARCHAR(12) NOT NULL CHECK (kind IN ('QUESTIONS', 'FEEDBACK', 'SIMILARITY')),
    target_id VARCHAR(64) NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}',
    status VARCHAR(8) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'FAILED')),
    result JSONB,
    error VARCHAR(500) NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    next_try_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS lms_ai_jobs_pending ON lms_ai_jobs (next_try_at) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS lms_ai_jobs_by_target ON lms_ai_jobs (target_id, created_at DESC);

-- Marks sent from the gradebook to an exam's marks sheet, for the record.
CREATE TABLE IF NOT EXISTS lms_mark_transfers (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    assessment_id VARCHAR(64) NOT NULL REFERENCES acad_assessments(id) ON DELETE CASCADE,
    items JSONB NOT NULL,
    students INTEGER NOT NULL,
    sent_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- ======================================================================
-- Institution profile: where a subscriber is and what it has. The national
-- dashboard and the resource allocator read it. Counts the modules already
-- know (students, teachers, books, seats) are taken from them; the *_reported
-- columns are for subscribers that do not use those modules.
-- ======================================================================

CREATE TABLE IF NOT EXISTS erp_institution_profiles (
    tenant_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    country VARCHAR(60) NOT NULL DEFAULT 'Bangladesh',
    division VARCHAR(60) NOT NULL DEFAULT '',
    district VARCHAR(60) NOT NULL DEFAULT '',
    upazila VARCHAR(100) NOT NULL DEFAULT '',
    area VARCHAR(12) NOT NULL DEFAULT '' CHECK (area IN ('', 'URBAN', 'SEMI_URBAN', 'RURAL', 'REMOTE')),
    latitude NUMERIC(9,6) CHECK (latitude IS NULL OR latitude BETWEEN -90 AND 90),
    longitude NUMERIC(9,6) CHECK (longitude IS NULL OR longitude BETWEEN -180 AND 180),
    eiin VARCHAR(12) NOT NULL DEFAULT '',
    established_year INTEGER CHECK (established_year IS NULL OR established_year BETWEEN 1800 AND 2200),
    ownership VARCHAR(12) NOT NULL DEFAULT '' CHECK (ownership IN ('', 'GOVERNMENT', 'MPO', 'PRIVATE', 'NGO', 'RELIGIOUS', 'OTHER')),
    levels TEXT[] NOT NULL DEFAULT '{}',
    shifts INTEGER CHECK (shifts IS NULL OR shifts BETWEEN 1 AND 3),
    classrooms INTEGER CHECK (classrooms IS NULL OR classrooms BETWEEN 0 AND 100000),
    science_labs INTEGER CHECK (science_labs IS NULL OR science_labs BETWEEN 0 AND 10000),
    computer_labs INTEGER CHECK (computer_labs IS NULL OR computer_labs BETWEEN 0 AND 10000),
    computers INTEGER CHECK (computers IS NULL OR computers BETWEEN 0 AND 1000000),
    has_electricity BOOLEAN,
    has_internet BOOLEAN,
    has_safe_water BOOLEAN,
    has_separate_toilets BOOLEAN,
    has_ramp BOOLEAN,
    students_reported INTEGER CHECK (students_reported IS NULL OR students_reported BETWEEN 0 AND 10000000),
    teachers_reported INTEGER CHECK (teachers_reported IS NULL OR teachers_reported BETWEEN 0 AND 1000000),
    books_reported INTEGER CHECK (books_reported IS NULL OR books_reported BETWEEN 0 AND 100000000),
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_institution_profiles_place ON erp_institution_profiles (country, division, district);

-- Every saved version, for year-on-year comparison and the research record.
CREATE TABLE IF NOT EXISTS erp_institution_profile_history (
    id VARCHAR(64) PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    snapshot JSONB NOT NULL,
    saved_by VARCHAR(255) NOT NULL DEFAULT '',
    saved_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_institution_profile_history ON erp_institution_profile_history (tenant_id, saved_at DESC);

-- ======================================================================
-- Links between an education authority and an institution. The authority
-- asks; the institution's admin accepts (choosing what it shares), declines,
-- or ends the link at any time. Only totals are ever shared, never a person.
-- ======================================================================

CREATE TABLE IF NOT EXISTS erp_authority_links (
    id VARCHAR(64) PRIMARY KEY,
    authority_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACTIVE', 'DECLINED', 'WITHDRAWN', 'ENDED')),
    requested_shares TEXT[] NOT NULL DEFAULT '{}',
    shares TEXT[] NOT NULL DEFAULT '{}',
    note VARCHAR(1000) NOT NULL DEFAULT '',
    requested_by VARCHAR(255) NOT NULL DEFAULT '',
    requested_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(1000) NOT NULL DEFAULT '',
    ended_by VARCHAR(255) NOT NULL DEFAULT '',
    ended_at TIMESTAMP WITH TIME ZONE,
    end_reason VARCHAR(1000) NOT NULL DEFAULT '',
    CHECK (authority_id <> institution_id)
);
-- One open request or live link per pair; past ones stay as history.
CREATE UNIQUE INDEX IF NOT EXISTS uq_authority_links_open ON erp_authority_links (authority_id, institution_id) WHERE status IN ('PENDING', 'ACTIVE');
CREATE INDEX IF NOT EXISTS idx_authority_links_institution ON erp_authority_links (institution_id, status);

-- ======================================================================
-- Smart Resource Allocator runs. Each run keeps the exact input (each
-- institution's indicators, from what it shares), the settings and the
-- result, so it can be checked and repeated. An approved run is final.
-- ======================================================================

CREATE TABLE IF NOT EXISTS alloc_runs (
    id VARCHAR(64) PRIMARY KEY,
    authority_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    resource VARCHAR(12) NOT NULL CHECK (resource IN ('FUNDS', 'COMPUTERS', 'BOOKS', 'TEACHERS', 'CLASSROOMS')),
    total BIGINT NOT NULL CHECK (total >= 0),
    method VARCHAR(8) NOT NULL CHECK (method IN ('SAW', 'TOPSIS')),
    distribute VARCHAR(12) NOT NULL CHECK (distribute IN ('NEED_X_SIZE', 'NEED_ONLY')),
    settings JSONB NOT NULL,
    input JSONB NOT NULL,
    result JSONB NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'APPROVED')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    approved_by VARCHAR(255) NOT NULL DEFAULT '',
    approved_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS idx_alloc_runs_authority ON alloc_runs (authority_id, created_at DESC);

-- ======================================================================
-- Early-warning scores, one per student per day it is worked out. Kept so
-- the school sees whether a student is getting better or worse, and so that,
-- once real outcomes exist (who left, who stayed), a model can be trained and
-- tested on them instead of on rules.
-- ======================================================================

CREATE TABLE IF NOT EXISTS risk_snapshots (
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    taken_on DATE NOT NULL,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    indicators JSONB NOT NULL,
    score NUMERIC(5,1) NOT NULL,
    level VARCHAR(16) NOT NULL,
    coverage NUMERIC(4,3) NOT NULL,
    PRIMARY KEY (student_id, taken_on)
);
CREATE INDEX IF NOT EXISTS idx_risk_snapshots_institution ON risk_snapshots (institution_id, taken_on DESC);

-- ======================================================================
-- Institution totals, worked out once and kept: the authority dashboard,
-- the allocator and the forecasts read these instead of counting every
-- record on every request. What an authority may see is still decided by
-- the link's shares when they are read. One copy a day is kept as history.
-- ======================================================================

CREATE TABLE IF NOT EXISTS inst_stats (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    stats JSONB NOT NULL,
    computed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    took_ms INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS inst_stats_history (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    on_date DATE NOT NULL,
    stats JSONB NOT NULL,
    PRIMARY KEY (institution_id, on_date)
);

-- Lookups by class (results, rosters) and by institution and day (attendance totals).
CREATE INDEX IF NOT EXISTS idx_acad_assessments_class ON acad_assessments (class_id);
CREATE INDEX IF NOT EXISTS idx_acad_attendance_sessions_inst_day ON acad_attendance_sessions (institution_id, held_on);

-- ======================================================================
-- Library, part 2: every physical copy, reservations, e-books and the
-- digital repository, scans (QR and RFID), stock checks and reminders.
-- ======================================================================

ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS hold_days INTEGER NOT NULL DEFAULT 3 CHECK (hold_days BETWEEN 1 AND 30);
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS max_holds INTEGER NOT NULL DEFAULT 3 CHECK (max_holds BETWEEN 0 AND 20);
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS lost_fee NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (lost_fee >= 0);
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS self_checkout BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS self_renew BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS reminders BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS ebook_loan_days INTEGER NOT NULL DEFAULT 14 CHECK (ebook_loan_days BETWEEN 1 AND 90);
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS accession_prefix VARCHAR(10) NOT NULL DEFAULT 'ACC';
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS next_accession INTEGER NOT NULL DEFAULT 1;

ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS call_number VARCHAR(40) NOT NULL DEFAULT '';
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS language VARCHAR(40) NOT NULL DEFAULT '';
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS published_year INTEGER CHECK (published_year BETWEEN 1400 AND 2200);
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS pages INTEGER CHECK (pages BETWEEN 1 AND 100000);
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS price NUMERIC(10,2) CHECK (price >= 0);
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS keywords VARCHAR(500) NOT NULL DEFAULT '';
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT '';
-- total_copies now counts the copies still held (not lost or withdrawn); the copies are the record.

-- One physical copy. Its accession number is printed as a QR label; an RFID tag is optional.
CREATE TABLE IF NOT EXISTS lib_copies (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    book_id VARCHAR(64) NOT NULL REFERENCES lib_books(id) ON DELETE CASCADE,
    accession_no VARCHAR(30) NOT NULL,
    rfid_tag VARCHAR(64),
    status VARCHAR(12) NOT NULL DEFAULT 'AVAILABLE'
      CHECK (status IN ('AVAILABLE', 'ON_LOAN', 'ON_HOLD', 'MISSING', 'LOST', 'DAMAGED', 'WITHDRAWN')),
    condition_note VARCHAR(300) NOT NULL DEFAULT '',
    price NUMERIC(10,2) CHECK (price >= 0),
    source VARCHAR(10) NOT NULL DEFAULT 'PURCHASE' CHECK (source IN ('PURCHASE', 'DONATION', 'GRANT', 'OTHER')),
    acquired_on DATE,
    last_seen_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS lib_copies_unique_accession ON lib_copies (institution_id, accession_no);
CREATE UNIQUE INDEX IF NOT EXISTS lib_copies_unique_rfid ON lib_copies (institution_id, rfid_tag) WHERE rfid_tag IS NOT NULL;
CREATE INDEX IF NOT EXISTS lib_copies_by_book ON lib_copies (book_id, status);

ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS copy_id VARCHAR(64) REFERENCES lib_copies(id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS outcome VARCHAR(10) CHECK (outcome IN ('RETURNED', 'LOST'));
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS late_fine NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (late_fine >= 0);
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS extra_charge NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (extra_charge >= 0);
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS charge_note VARCHAR(300) NOT NULL DEFAULT '';
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS channel VARCHAR(10) NOT NULL DEFAULT 'DESK' CHECK (channel IN ('DESK', 'SCAN', 'SELF'));
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS invoice_id VARCHAR(64);
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS reminded VARCHAR(10) NOT NULL DEFAULT '';
UPDATE lib_loans SET outcome = 'RETURNED', late_fine = fine_amount WHERE returned_on IS NOT NULL AND outcome IS NULL;
CREATE INDEX IF NOT EXISTS lib_loans_by_copy ON lib_loans (copy_id);
CREATE INDEX IF NOT EXISTS lib_loans_by_issue ON lib_loans (institution_id, issued_on);

-- A fine can also be sent to the student's fee account (Finance), which then collects it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'lib_loans_fine_status_check' AND pg_get_constraintdef(oid) LIKE '%INVOICED%') THEN
    ALTER TABLE lib_loans DROP CONSTRAINT IF EXISTS lib_loans_fine_status_check;
    ALTER TABLE lib_loans ADD CONSTRAINT lib_loans_fine_status_check CHECK (fine_status IN ('NONE', 'DUE', 'PAID', 'WAIVED', 'INVOICED'));
  END IF;
END $$;

-- Books recorded before copies existed get their copies, numbered per institution, once.
WITH need AS (
  SELECT b.id, b.institution_id, b.created_at, g AS k FROM lib_books b CROSS JOIN LATERAL generate_series(1, b.total_copies) g
  WHERE b.total_copies > 0 AND NOT EXISTS (SELECT 1 FROM lib_copies c WHERE c.book_id = b.id)
), numbered AS (
  SELECT n.*, ROW_NUMBER() OVER (PARTITION BY n.institution_id ORDER BY n.created_at, n.id, n.k)
    + COALESCE((SELECT s.next_accession FROM lib_settings s WHERE s.institution_id = n.institution_id), 1) - 1 AS seq
  FROM need n
)
INSERT INTO lib_copies (id, institution_id, book_id, accession_no)
SELECT md5(n.id || '-' || n.k), n.institution_id, n.id, 'ACC-' || LPAD(n.seq::text, 6, '0') FROM numbered n
ON CONFLICT DO NOTHING;
INSERT INTO lib_settings (institution_id, next_accession)
SELECT institution_id, COUNT(*) + 1 FROM lib_copies GROUP BY institution_id
ON CONFLICT (institution_id) DO UPDATE SET next_accession = GREATEST(lib_settings.next_accession, EXCLUDED.next_accession);
-- Open loans from before copies existed are tied to a copy of their book.
DO $$
DECLARE loan RECORD; pick VARCHAR(64);
BEGIN
  FOR loan IN SELECT id, book_id FROM lib_loans WHERE copy_id IS NULL AND returned_on IS NULL LOOP
    SELECT id INTO pick FROM lib_copies WHERE book_id = loan.book_id AND status = 'AVAILABLE' ORDER BY accession_no LIMIT 1;
    IF pick IS NOT NULL THEN
      UPDATE lib_copies SET status = 'ON_LOAN' WHERE id = pick;
      UPDATE lib_loans SET copy_id = pick WHERE id = loan.id;
    END IF;
  END LOOP;
END $$;

-- A reservation. WAITING in a queue per title; READY once a copy is set aside until ready_until.
CREATE TABLE IF NOT EXISTS lib_holds (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    book_id VARCHAR(64) NOT NULL REFERENCES lib_books(id) ON DELETE CASCADE,
    borrower_type VARCHAR(10) NOT NULL CHECK (borrower_type IN ('STUDENT', 'TEACHER')),
    borrower_id VARCHAR(64) NOT NULL,
    borrower_no VARCHAR(40) NOT NULL,
    borrower_name VARCHAR(150) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'READY', 'FULFILLED', 'CANCELLED', 'EXPIRED')),
    copy_id VARCHAR(64) REFERENCES lib_copies(id) ON DELETE SET NULL,
    ready_until DATE,
    notified BOOLEAN NOT NULL DEFAULT FALSE,
    placed_by VARCHAR(255) NOT NULL DEFAULT '',
    placed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    closed_at TIMESTAMP WITH TIME ZONE
);
CREATE UNIQUE INDEX IF NOT EXISTS lib_holds_one_open ON lib_holds (book_id, borrower_type, borrower_id) WHERE status IN ('WAITING', 'READY');
CREATE INDEX IF NOT EXISTS lib_holds_queue ON lib_holds (book_id, status, placed_at);

-- Uploaded files of e-books and repository items. Kept apart so lists never read the bytes.
-- A file is attached to an item after upload; unattached ones are cleared after a day.
CREATE TABLE IF NOT EXISTS lib_files (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    file_name VARCHAR(200) NOT NULL,
    mime_type VARCHAR(120) NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    content BYTEA NOT NULL,
    uploaded_by VARCHAR(255) NOT NULL DEFAULT '',
    attached BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- E-books (collection EBOOK) and the institutional repository (collection REPOSITORY): theses,
-- papers, question papers and the like. Anyone may submit; the library publishes.
CREATE TABLE IF NOT EXISTS lib_digital_items (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    collection VARCHAR(12) NOT NULL CHECK (collection IN ('EBOOK', 'REPOSITORY')),
    item_type VARCHAR(20) NOT NULL,
    title VARCHAR(300) NOT NULL,
    authors VARCHAR(500) NOT NULL DEFAULT '',
    supervisor VARCHAR(200) NOT NULL DEFAULT '',
    publisher VARCHAR(200) NOT NULL DEFAULT '',
    published_year INTEGER CHECK (published_year BETWEEN 1400 AND 2200),
    isbn VARCHAR(20) NOT NULL DEFAULT '',
    doi VARCHAR(200) NOT NULL DEFAULT '',
    language VARCHAR(40) NOT NULL DEFAULT '',
    subject VARCHAR(150) NOT NULL DEFAULT '',
    department VARCHAR(150) NOT NULL DEFAULT '',
    keywords VARCHAR(500) NOT NULL DEFAULT '',
    abstract TEXT NOT NULL DEFAULT '',
    licence VARCHAR(60) NOT NULL DEFAULT '',
    audience VARCHAR(10) NOT NULL DEFAULT 'MEMBERS' CHECK (audience IN ('PUBLIC', 'MEMBERS', 'STAFF')),
    allow_download BOOLEAN NOT NULL DEFAULT TRUE,
    lending VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (lending IN ('OPEN', 'LIMITED')),
    copies_licensed INTEGER CHECK (copies_licensed BETWEEN 1 AND 10000),
    embargo_until DATE,
    status VARCHAR(10) NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'PUBLISHED', 'REJECTED', 'WITHDRAWN')),
    review_note VARCHAR(500) NOT NULL DEFAULT '',
    submitter_type VARCHAR(10) NOT NULL DEFAULT 'STAFF' CHECK (submitter_type IN ('STAFF', 'STUDENT')),
    submitter_ref VARCHAR(255) NOT NULL DEFAULT '',
    submitter_name VARCHAR(150) NOT NULL DEFAULT '',
    reviewed_by VARCHAR(255) NOT NULL DEFAULT '',
    reviewed_at TIMESTAMP WITH TIME ZONE,
    published_at TIMESTAMP WITH TIME ZONE,
    file_id VARCHAR(64) REFERENCES lib_files(id) DEFERRABLE INITIALLY DEFERRED,
    file_name VARCHAR(200) NOT NULL DEFAULT '',
    mime_type VARCHAR(120) NOT NULL DEFAULT '',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    downloads INTEGER NOT NULL DEFAULT 0,
    search tsvector GENERATED ALWAYS AS (
      setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
      setweight(to_tsvector('simple', coalesce(authors, '') || ' ' || coalesce(keywords, '') || ' ' || coalesce(subject, '')), 'B') ||
      setweight(to_tsvector('simple', coalesce(abstract, '')), 'C')) STORED,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lib_digital_by_tenant ON lib_digital_items (institution_id, collection, status);
CREATE INDEX IF NOT EXISTS lib_digital_search ON lib_digital_items USING GIN (search);

-- A licensed e-book lent to one reader for a while (controlled digital lending).
CREATE TABLE IF NOT EXISTS lib_digital_loans (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES lib_digital_items(id) ON DELETE CASCADE,
    reader_key VARCHAR(80) NOT NULL,
    reader_name VARCHAR(150) NOT NULL DEFAULT '',
    borrowed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    returned_at TIMESTAMP WITH TIME ZONE
);
CREATE UNIQUE INDEX IF NOT EXISTS lib_digital_loans_one_open ON lib_digital_loans (item_id, reader_key) WHERE returned_at IS NULL;

-- Each opening and download, for the usage report. reader_key is "user:<id>", "student:<id>" or "public".
CREATE TABLE IF NOT EXISTS lib_digital_events (
    id BIGSERIAL PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    item_id VARCHAR(64) NOT NULL REFERENCES lib_digital_items(id) ON DELETE CASCADE,
    reader_key VARCHAR(80) NOT NULL,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('VIEW', 'DOWNLOAD')),
    at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lib_digital_events_by_item ON lib_digital_events (institution_id, at);

-- Every scan at the desk, the gate, a self-checkout or a stock check.
CREATE TABLE IF NOT EXISTS lib_scan_events (
    id BIGSERIAL PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code VARCHAR(80) NOT NULL,
    source VARCHAR(10) NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('QR', 'RFID', 'BARCODE', 'MANUAL')),
    action VARCHAR(12) NOT NULL CHECK (action IN ('ISSUE', 'RETURN', 'LOOKUP', 'GATE', 'STOCK', 'SELF_ISSUE')),
    result VARCHAR(10) NOT NULL CHECK (result IN ('OK', 'ALERT', 'UNKNOWN', 'REFUSED')),
    copy_id VARCHAR(64),
    message VARCHAR(300) NOT NULL DEFAULT '',
    by_user VARCHAR(255) NOT NULL DEFAULT '',
    at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lib_scan_events_recent ON lib_scan_events (institution_id, at DESC);

-- A stock check: copies are scanned on the shelves; on closing, what was not seen can be marked missing.
CREATE TABLE IF NOT EXISTS lib_stock_checks (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(150) NOT NULL,
    shelf VARCHAR(50) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    started_by VARCHAR(255) NOT NULL DEFAULT '',
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    closed_by VARCHAR(255) NOT NULL DEFAULT '',
    closed_at TIMESTAMP WITH TIME ZONE,
    result JSONB
);
CREATE UNIQUE INDEX IF NOT EXISTS lib_stock_checks_one_open ON lib_stock_checks (institution_id) WHERE status = 'OPEN';
CREATE TABLE IF NOT EXISTS lib_stock_scans (
    check_id VARCHAR(64) NOT NULL REFERENCES lib_stock_checks(id) ON DELETE CASCADE,
    copy_id VARCHAR(64) NOT NULL REFERENCES lib_copies(id) ON DELETE CASCADE,
    scanned_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (check_id, copy_id)
);

-- ======================================================================
-- Library, part 3: the platform-wide library. Public e-books of every
-- institution can be found and read by anyone; printed catalogues can be
-- shared. Readers save titles to their shelf, rate and review them, and
-- each title shows who is reading it now and how often it has been read.
-- ======================================================================

-- Whether the institution lists its printed books in the platform-wide catalogue (titles and
-- availability only; never who has borrowed them).
ALTER TABLE lib_settings ADD COLUMN IF NOT EXISTS share_catalogue BOOLEAN NOT NULL DEFAULT FALSE;

-- A title saved to a reader's shelf. Exactly one of book_id (a printed title) or digital_id (an
-- e-book or repository item) is set. A reader may be from another institution than the item's.
-- reader_key is "user:<id>" or "student:<id>", the same as in lib_digital_events.
CREATE TABLE IF NOT EXISTS lib_saves (
    id VARCHAR(64) PRIMARY KEY,
    book_id VARCHAR(64) REFERENCES lib_books(id) ON DELETE CASCADE,
    digital_id VARCHAR(64) REFERENCES lib_digital_items(id) ON DELETE CASCADE,
    owner_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reader_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reader_key VARCHAR(80) NOT NULL,
    reader_role VARCHAR(10) NOT NULL CHECK (reader_role IN ('STUDENT', 'STAFF')),
    reader_name VARCHAR(150) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (num_nonnulls(book_id, digital_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS lib_saves_one_book ON lib_saves (book_id, reader_key) WHERE book_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lib_saves_one_digital ON lib_saves (digital_id, reader_key) WHERE digital_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lib_saves_by_reader ON lib_saves (reader_key, created_at DESC);

-- A rating (1 to 5 stars) with an optional written review; one per reader per title. The owning
-- library may hide a review (with a reason); hidden reviews do not count towards the rating.
-- verified: the reviewer had opened the e-book or borrowed the printed book.
CREATE TABLE IF NOT EXISTS lib_reviews (
    id VARCHAR(64) PRIMARY KEY,
    book_id VARCHAR(64) REFERENCES lib_books(id) ON DELETE CASCADE,
    digital_id VARCHAR(64) REFERENCES lib_digital_items(id) ON DELETE CASCADE,
    owner_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reader_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reader_key VARCHAR(80) NOT NULL,
    reader_role VARCHAR(10) NOT NULL CHECK (reader_role IN ('STUDENT', 'STAFF')),
    reader_name VARCHAR(150) NOT NULL DEFAULT '',
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    body TEXT NOT NULL DEFAULT '',
    verified BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(10) NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE', 'HIDDEN')),
    hidden_reason VARCHAR(300) NOT NULL DEFAULT '',
    hidden_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (num_nonnulls(book_id, digital_id) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS lib_reviews_one_book ON lib_reviews (book_id, reader_key) WHERE book_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lib_reviews_one_digital ON lib_reviews (digital_id, reader_key) WHERE digital_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS lib_reviews_moderation ON lib_reviews (owner_institution_id, created_at DESC);

-- Who has an e-book open right now. The reader's page checks in every 30 seconds; a session not
-- seen for 90 seconds no longer counts. Old rows are cleared by the library jobs.
CREATE TABLE IF NOT EXISTS lib_reading_sessions (
    digital_id VARCHAR(64) NOT NULL REFERENCES lib_digital_items(id) ON DELETE CASCADE,
    session VARCHAR(64) NOT NULL,
    reader_key VARCHAR(80) NOT NULL DEFAULT 'public',
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    last_seen TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (digital_id, session)
);
CREATE INDEX IF NOT EXISTS lib_reading_sessions_seen ON lib_reading_sessions (digital_id, last_seen);

-- Distinct readers of an item are counted from the events.
CREATE INDEX IF NOT EXISTS lib_digital_events_by_reader ON lib_digital_events (item_id, reader_key);

-- ======================================================================
-- Library, part 4: what kind of book a title is, exactly where it is kept
-- (room, shelf, locker), and up to five pictures of it (cover, contents
-- pages...). Shown to signed-in readers only.
-- ======================================================================
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS book_type VARCHAR(20) NOT NULL DEFAULT 'OTHER';
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS room VARCHAR(80) NOT NULL DEFAULT '';
ALTER TABLE lib_books ADD COLUMN IF NOT EXISTS locker VARCHAR(50) NOT NULL DEFAULT '';

-- Pictures of a printed title, at most five (checked with the title row locked). One may be the cover.
CREATE TABLE IF NOT EXISTS lib_book_images (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    book_id VARCHAR(64) NOT NULL REFERENCES lib_books(id) ON DELETE CASCADE,
    kind VARCHAR(12) NOT NULL DEFAULT 'OTHER' CHECK (kind IN ('COVER', 'BACK_COVER', 'TITLE_PAGE', 'CONTENTS', 'SAMPLE_PAGE', 'OTHER')),
    caption VARCHAR(150) NOT NULL DEFAULT '',
    position SMALLINT NOT NULL DEFAULT 0,
    mime_type VARCHAR(40) NOT NULL,
    size_bytes INTEGER NOT NULL,
    content BYTEA NOT NULL,
    uploaded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS lib_book_images_by_book ON lib_book_images (book_id, position);
CREATE UNIQUE INDEX IF NOT EXISTS lib_book_images_one_cover ON lib_book_images (book_id) WHERE kind = 'COVER';
-- Shelf and locker numbers are codes, so "l-12 " and "L-12" are one locker (one locker holds many titles).
UPDATE lib_books SET shelf = UPPER(REGEXP_REPLACE(TRIM(shelf), '\s+', ' ', 'g')), locker = UPPER(REGEXP_REPLACE(TRIM(locker), '\s+', ' ', 'g'))
WHERE shelf <> UPPER(REGEXP_REPLACE(TRIM(shelf), '\s+', ' ', 'g')) OR locker <> UPPER(REGEXP_REPLACE(TRIM(locker), '\s+', ' ', 'g'));
CREATE INDEX IF NOT EXISTS lib_books_by_place ON lib_books (institution_id, room, shelf, locker);

-- ======================================================================
-- Library, part 5: tickets. When a reserved book is allocated to a reader
-- (set aside for them), the reservation gets a unique ticket number. The
-- reader shows it at the desk within the collection days (default 2) to
-- take the book; the loan keeps the same ticket, and the book is returned
-- with it. A loan made without a reservation gets its own ticket.
-- ======================================================================
ALTER TABLE lib_settings ALTER COLUMN hold_days SET DEFAULT 2;
ALTER TABLE lib_holds ADD COLUMN IF NOT EXISTS ticket_no VARCHAR(16);
ALTER TABLE lib_holds ADD COLUMN IF NOT EXISTS allocated_at TIMESTAMP WITH TIME ZONE;
-- Whether the reader was told their uncollected allocation was cancelled.
ALTER TABLE lib_holds ADD COLUMN IF NOT EXISTS expiry_notified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS ticket_no VARCHAR(16);
UPDATE lib_loans SET ticket_no = 'TK-' || UPPER(SUBSTR(MD5(id || random()::text), 1, 8)) WHERE ticket_no IS NULL;
UPDATE lib_holds SET ticket_no = 'TK-' || UPPER(SUBSTR(MD5(id || random()::text), 1, 8)), allocated_at = COALESCE(allocated_at, placed_at)
WHERE ticket_no IS NULL AND status = 'READY';
-- Holds that lapsed before tickets existed were never announced and need no notice now.
UPDATE lib_holds SET expiry_notified = TRUE WHERE status = 'EXPIRED' AND ticket_no IS NULL AND NOT expiry_notified;
CREATE UNIQUE INDEX IF NOT EXISTS lib_holds_ticket ON lib_holds (institution_id, ticket_no) WHERE ticket_no IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lib_loans_ticket ON lib_loans (institution_id, ticket_no) WHERE ticket_no IS NOT NULL;

-- ======================================================================
-- Library, part 6: a "last day to collect" reminder, return receipts, and
-- paying library fines online with bKash (the institution's bKash account,
-- the same one hostel rent uses).
-- ======================================================================
ALTER TABLE lib_holds ADD COLUMN IF NOT EXISTS last_day_notified BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS fine_paid_at TIMESTAMP WITH TIME ZONE;
-- The bKash transaction (or other reference) a fine was paid with.
ALTER TABLE lib_loans ADD COLUMN IF NOT EXISTS fine_payment_ref VARCHAR(100) NOT NULL DEFAULT '';

-- One online payment of one or more of a reader's fines. The fines are marked paid only when bKash
-- confirms the money moved; the amount and the loans are checked again at that moment.
CREATE TABLE IF NOT EXISTS lib_fine_payments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    borrower_type VARCHAR(10) NOT NULL CHECK (borrower_type IN ('STUDENT', 'TEACHER')),
    borrower_id VARCHAR(64) NOT NULL,
    borrower_no VARCHAR(40) NOT NULL,
    borrower_name VARCHAR(150) NOT NULL,
    loan_ids TEXT[] NOT NULL,
    amount NUMERIC(10,2) NOT NULL CHECK (amount > 0),
    provider VARCHAR(20) NOT NULL DEFAULT 'bKash',
    environment VARCHAR(10) NOT NULL,
    callback_hash CHAR(64) NOT NULL UNIQUE,
    merchant_invoice_number VARCHAR(64) NOT NULL UNIQUE,
    status VARCHAR(10) NOT NULL DEFAULT 'Created'
        CHECK (status IN ('Created', 'Initiated', 'Completed', 'Failed', 'Cancelled', 'Expired', 'Review')),
    gateway_payment_id VARCHAR(100),
    trx_id VARCHAR(100),
    checkout_url TEXT NOT NULL DEFAULT '',
    receipt_no VARCHAR(30),
    status_code VARCHAR(20) NOT NULL DEFAULT '',
    status_message VARCHAR(500) NOT NULL DEFAULT '',
    review_reason VARCHAR(500) NOT NULL DEFAULT '',
    next_check_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS lib_fine_payments_gateway_id ON lib_fine_payments (provider, gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lib_fine_payments_trx ON lib_fine_payments (provider, trx_id) WHERE trx_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS lib_fine_payments_receipt ON lib_fine_payments (institution_id, receipt_no) WHERE receipt_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS lib_fine_payments_open ON lib_fine_payments (status, next_check_at);
CREATE INDEX IF NOT EXISTS lib_fine_payments_list ON lib_fine_payments (institution_id, created_at DESC);

-- ======================================================================
-- Module 15, Research Management: research papers. People the institution
-- gives research.create post their own papers; people with research.read
-- read everyone's. An author may make a paper public: anyone with its link
-- reads it without signing in. People with research.manage_papers hide or
-- delete any paper; research.manage_access blocks people from the module,
-- from posting or from reading.
-- ======================================================================

-- Uploaded paper files, kept apart so lists never read the bytes. Unattached ones are cleared after a day.
CREATE TABLE IF NOT EXISTS research_files (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    file_name VARCHAR(200) NOT NULL,
    mime_type VARCHAR(120) NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 VARCHAR(64) NOT NULL,
    content BYTEA NOT NULL,
    uploaded_by VARCHAR(64) NOT NULL,
    attached BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS research_papers (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    author_user_id VARCHAR(64) NOT NULL,
    author_name VARCHAR(150) NOT NULL,
    author_kind VARCHAR(10) NOT NULL CHECK (author_kind IN ('STUDENT', 'TEACHER', 'STAFF')),
    title VARCHAR(300) NOT NULL,
    co_authors VARCHAR(500) NOT NULL DEFAULT '',
    abstract TEXT NOT NULL DEFAULT '',
    keywords VARCHAR(500) NOT NULL DEFAULT '',
    field VARCHAR(150) NOT NULL DEFAULT '',
    paper_type VARCHAR(20) NOT NULL DEFAULT 'RESEARCH_PAPER',
    venue VARCHAR(250) NOT NULL DEFAULT '',
    published_year INTEGER CHECK (published_year BETWEEN 1900 AND 2200),
    doi VARCHAR(200) NOT NULL DEFAULT '',
    language VARCHAR(40) NOT NULL DEFAULT '',
    -- DRAFT: only the author sees it. POSTED: readers of the institution see it.
    status VARCHAR(10) NOT NULL DEFAULT 'POSTED' CHECK (status IN ('DRAFT', 'POSTED')),
    -- PUBLIC: anyone with the link reads it, without signing in (only while POSTED and not blocked).
    visibility VARCHAR(10) NOT NULL DEFAULT 'INTERNAL' CHECK (visibility IN ('INTERNAL', 'PUBLIC')),
    public_token VARCHAR(40) UNIQUE,
    allow_download BOOLEAN NOT NULL DEFAULT TRUE,
    blocked BOOLEAN NOT NULL DEFAULT FALSE,
    block_reason VARCHAR(500) NOT NULL DEFAULT '',
    blocked_by VARCHAR(255) NOT NULL DEFAULT '',
    blocked_at TIMESTAMP WITH TIME ZONE,
    file_id VARCHAR(64) REFERENCES research_files(id) DEFERRABLE INITIALLY DEFERRED,
    file_name VARCHAR(200) NOT NULL DEFAULT '',
    mime_type VARCHAR(120) NOT NULL DEFAULT '',
    size_bytes INTEGER NOT NULL DEFAULT 0,
    views INTEGER NOT NULL DEFAULT 0,
    public_views INTEGER NOT NULL DEFAULT 0,
    downloads INTEGER NOT NULL DEFAULT 0,
    search tsvector GENERATED ALWAYS AS (
      setweight(to_tsvector('simple', coalesce(title, '')), 'A') ||
      setweight(to_tsvector('simple', coalesce(author_name, '') || ' ' || coalesce(co_authors, '') || ' ' || coalesce(keywords, '') || ' ' || coalesce(field, '')), 'B') ||
      setweight(to_tsvector('simple', coalesce(abstract, '')), 'C')) STORED,
    posted_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS research_papers_by_tenant ON research_papers (institution_id, status, posted_at DESC);
CREATE INDEX IF NOT EXISTS research_papers_by_author ON research_papers (institution_id, author_user_id);
CREATE INDEX IF NOT EXISTS research_papers_search ON research_papers USING GIN (search);

-- An author's public page: every paper of theirs that is public, at one link they can share.
CREATE TABLE IF NOT EXISTS research_authors (
    user_id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    public_token VARCHAR(40) NOT NULL UNIQUE,
    page_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    bio VARCHAR(1000) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- A person kept out of the module (ALL), out of posting (POST) or out of reading others' papers (READ).
CREATE TABLE IF NOT EXISTS research_blocks (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    scope VARCHAR(5) NOT NULL CHECK (scope IN ('ALL', 'POST', 'READ')),
    reason VARCHAR(500) NOT NULL,
    blocked_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, scope)
);
CREATE INDEX IF NOT EXISTS research_blocks_by_tenant ON research_blocks (institution_id);

-- ======================================================================
-- Research, part 2: likes, star ratings and comments on papers. Anyone who
-- may read a paper may react to it: a private paper's own institution, a
-- public paper's readers in every institution on the platform. The paper's
-- institution moderates its comments.
-- ======================================================================
CREATE TABLE IF NOT EXISTS research_likes (
    paper_id VARCHAR(64) NOT NULL REFERENCES research_papers(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (paper_id, user_id)
);

-- One rating (1 to 5 stars) per reader per paper; rating again replaces it.
CREATE TABLE IF NOT EXISTS research_ratings (
    paper_id VARCHAR(64) NOT NULL REFERENCES research_papers(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    rating SMALLINT NOT NULL CHECK (rating BETWEEN 1 AND 5),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (paper_id, user_id)
);

-- Comments, with one level of replies (parent_id). A hidden comment stays visible to its writer
-- (with the reason) and to the paper's institution's moderators only.
CREATE TABLE IF NOT EXISTS research_comments (
    id VARCHAR(64) PRIMARY KEY,
    paper_id VARCHAR(64) NOT NULL REFERENCES research_papers(id) ON DELETE CASCADE,
    parent_id VARCHAR(64) REFERENCES research_comments(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(150) NOT NULL,
    user_kind VARCHAR(10) NOT NULL CHECK (user_kind IN ('STUDENT', 'TEACHER', 'STAFF')),
    user_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    status VARCHAR(10) NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE', 'HIDDEN')),
    hidden_reason VARCHAR(500) NOT NULL DEFAULT '',
    hidden_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    edited_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS research_comments_by_paper ON research_comments (paper_id, created_at);
-- The platform-wide list reads public papers of every institution.
CREATE INDEX IF NOT EXISTS research_papers_public ON research_papers (posted_at DESC) WHERE status = 'POSTED' AND visibility = 'PUBLIC' AND NOT blocked;

-- ======================================================================
-- Research, part 3: calls for collaborators. A student or teacher who may
-- post says what they are researching and who they need; readers answer in
-- the comments, say they are interested, or write to them by email or
-- WhatsApp (the contacts the poster chose to show, to signed-in readers
-- only). INTERNAL calls stay in the poster's institution; PUBLIC calls reach
-- readers of every institution on the platform.
-- ======================================================================
CREATE TABLE IF NOT EXISTS research_calls (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(150) NOT NULL,
    user_kind VARCHAR(10) NOT NULL CHECK (user_kind IN ('STUDENT', 'TEACHER', 'STAFF')),
    topic VARCHAR(300) NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    field VARCHAR(150) NOT NULL DEFAULT '',
    keywords VARCHAR(500) NOT NULL DEFAULT '',
    -- Who they need: skills, roles, the kind of help.
    looking_for VARCHAR(1000) NOT NULL DEFAULT '',
    -- How many people they want (NULL: not said).
    spots SMALLINT CHECK (spots BETWEEN 1 AND 50),
    closes_on DATE,
    visibility VARCHAR(10) NOT NULL DEFAULT 'INTERNAL' CHECK (visibility IN ('INTERNAL', 'PUBLIC')),
    contact_email VARCHAR(200) NOT NULL DEFAULT '',
    -- Digits with the country code, e.g. 8801712345678.
    contact_whatsapp VARCHAR(20) NOT NULL DEFAULT '',
    -- OPEN: taking people. CLOSED: the poster closed it (team found, or no longer needed).
    status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    closed_at TIMESTAMP WITH TIME ZONE,
    blocked BOOLEAN NOT NULL DEFAULT FALSE,
    block_reason VARCHAR(500) NOT NULL DEFAULT '',
    blocked_by VARCHAR(255) NOT NULL DEFAULT '',
    blocked_at TIMESTAMP WITH TIME ZONE,
    views INTEGER NOT NULL DEFAULT 0,
    search tsvector GENERATED ALWAYS AS (
      setweight(to_tsvector('simple', coalesce(topic, '')), 'A') ||
      setweight(to_tsvector('simple', coalesce(user_name, '') || ' ' || coalesce(keywords, '') || ' ' || coalesce(field, '') || ' ' || coalesce(looking_for, '')), 'B') ||
      setweight(to_tsvector('simple', coalesce(details, '')), 'C')) STORED,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS research_calls_by_tenant ON research_calls (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS research_calls_by_user ON research_calls (user_id);
CREATE INDEX IF NOT EXISTS research_calls_public ON research_calls (created_at DESC) WHERE visibility = 'PUBLIC' AND NOT blocked;
CREATE INDEX IF NOT EXISTS research_calls_search ON research_calls USING GIN (search);

-- "I want to join": one per reader per call, with a short note. The poster accepts or declines.
CREATE TABLE IF NOT EXISTS research_call_interests (
    call_id VARCHAR(64) NOT NULL REFERENCES research_calls(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(150) NOT NULL,
    user_kind VARCHAR(10) NOT NULL CHECK (user_kind IN ('STUDENT', 'TEACHER', 'STAFF')),
    user_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    note VARCHAR(1000) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    decided_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (call_id, user_id)
);

-- Comments on calls, with one level of replies, moderated like paper comments.
CREATE TABLE IF NOT EXISTS research_call_comments (
    id VARCHAR(64) PRIMARY KEY,
    call_id VARCHAR(64) NOT NULL REFERENCES research_calls(id) ON DELETE CASCADE,
    parent_id VARCHAR(64) REFERENCES research_call_comments(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL,
    user_name VARCHAR(150) NOT NULL,
    user_kind VARCHAR(10) NOT NULL CHECK (user_kind IN ('STUDENT', 'TEACHER', 'STAFF')),
    user_institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
    status VARCHAR(10) NOT NULL DEFAULT 'VISIBLE' CHECK (status IN ('VISIBLE', 'HIDDEN')),
    hidden_reason VARCHAR(500) NOT NULL DEFAULT '',
    hidden_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    edited_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS research_call_comments_by_call ON research_call_comments (call_id, created_at);

-- The system is CERIMS (Centralized Education Resource and Information Management System); rows
-- still holding the old default name take the new one.
UPDATE system_settings SET system_name = 'CERIMS' WHERE system_name = 'NextGen Institutional ERP System';

-- ======================================================================
-- Class routine and the academic calendar. A section's weekly routine is a set of slots: on a
-- weekday, from a time to a time, a class (a course taught by its teacher) or another activity
-- (assembly, tiffin break). The calendar holds holidays, exam days and events, and the weekly
-- off days, so attendance can say which days had classes, which were holidays, and which were
-- the student's leave.
-- ======================================================================
CREATE TABLE IF NOT EXISTS acad_routine_slots (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    section_id VARCHAR(64) NOT NULL REFERENCES acad_sections(id) ON DELETE CASCADE,
    -- NULL: not a class (label says what it is).
    class_id VARCHAR(64) REFERENCES acad_classes(id) ON DELETE CASCADE,
    -- 0 Sunday to 6 Saturday.
    weekday SMALLINT NOT NULL CHECK (weekday BETWEEN 0 AND 6),
    starts_at TIME NOT NULL,
    ends_at TIME NOT NULL,
    label VARCHAR(100) NOT NULL DEFAULT '',
    room VARCHAR(50) NOT NULL DEFAULT '',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (ends_at > starts_at),
    CHECK (class_id IS NOT NULL OR label <> '')
);
CREATE INDEX IF NOT EXISTS acad_routine_by_section ON acad_routine_slots (section_id, weekday, starts_at);
CREATE INDEX IF NOT EXISTS acad_routine_by_class ON acad_routine_slots (class_id);

CREATE TABLE IF NOT EXISTS acad_calendar_days (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    starts_on DATE NOT NULL,
    ends_on DATE NOT NULL,
    -- HOLIDAY: no classes. EXAM and EVENT: classes may not run as usual; shown on the calendar.
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('HOLIDAY', 'EXAM', 'EVENT')),
    title VARCHAR(200) NOT NULL,
    note VARCHAR(1000) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS acad_calendar_by_tenant ON acad_calendar_days (institution_id, starts_on);

-- The weekly off days (0 Sunday to 6 Saturday). Friday by default.
CREATE TABLE IF NOT EXISTS acad_calendar_settings (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    weekly_off SMALLINT[] NOT NULL DEFAULT '{5}',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- ---- Realtime notifications and guardian–teacher chat (guardian module, phase 2) ----

-- A notice for one signed-in user (a guardian, a teacher...). Pushed over the WebSocket when they
-- are online and kept here for when they are not. ref_key stops the same event being sent twice.
CREATE TABLE IF NOT EXISTS erp_user_notifications (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    user_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    kind VARCHAR(40) NOT NULL,
    title VARCHAR(300) NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    student_no VARCHAR(100),
    link VARCHAR(300),
    data JSONB NOT NULL DEFAULT '{}',
    ref_key VARCHAR(300) NOT NULL,
    read_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, ref_key)
);
CREATE INDEX IF NOT EXISTS erp_user_notifications_mine ON erp_user_notifications (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS erp_user_notifications_unread ON erp_user_notifications (user_id) WHERE read_at IS NULL;

-- One conversation between a guardian and a teacher about one child.
CREATE TABLE IF NOT EXISTS chat_threads (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL,
    student_no VARCHAR(100) NOT NULL,
    guardian_user_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    teacher_id VARCHAR(64) NOT NULL REFERENCES acad_teachers(id) ON DELETE CASCADE,
    started_by VARCHAR(20) NOT NULL CHECK (started_by IN ('GUARDIAN', 'TEACHER')),
    guardian_read_at TIMESTAMP WITH TIME ZONE,
    teacher_read_at TIMESTAMP WITH TIME ZONE,
    last_message_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_threads_pair ON chat_threads (institution_id, LOWER(student_no), guardian_user_id, teacher_id);
CREATE INDEX IF NOT EXISTS chat_threads_teacher ON chat_threads (teacher_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS chat_threads_guardian ON chat_threads (guardian_user_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
    id VARCHAR(64) PRIMARY KEY,
    thread_id VARCHAR(64) NOT NULL REFERENCES chat_threads(id) ON DELETE CASCADE,
    sender_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    sender_role VARCHAR(20) NOT NULL CHECK (sender_role IN ('GUARDIAN', 'TEACHER')),
    sender_name VARCHAR(255) NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS chat_messages_thread ON chat_messages (thread_id, created_at);

-- Absence emails to guardians: an in-app notice can also be emailed. PENDING waits until email_due_at
-- (a short grace period, so a corrected register sends nothing), SENDING is a lease a worker holds,
-- then SENT, FAILED or SKIPPED (no email address, turned off, or email not set up).
ALTER TABLE erp_user_notifications ADD COLUMN IF NOT EXISTS email_status VARCHAR(12)
    CHECK (email_status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED'));
ALTER TABLE erp_user_notifications ADD COLUMN IF NOT EXISTS email_due_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE erp_user_notifications ADD COLUMN IF NOT EXISTS email_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE erp_user_notifications ADD COLUMN IF NOT EXISTS emailed_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE erp_user_notifications ADD COLUMN IF NOT EXISTS email_error VARCHAR(500);
CREATE INDEX IF NOT EXISTS erp_user_notifications_email_due ON erp_user_notifications (email_due_at) WHERE email_status IN ('PENDING', 'SENDING');

-- What a user wants by email. No row means the defaults.
CREATE TABLE IF NOT EXISTS erp_notification_prefs (
    user_id VARCHAR(64) PRIMARY KEY REFERENCES erp_users(id) ON DELETE CASCADE,
    absence_email BOOLEAN NOT NULL DEFAULT TRUE,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- ---- Guardian module, phase 3: tuition and fees paid online with bKash ----
-- One checkout for one invoice (the whole balance or part of it). When bKash confirms, a normal
-- BKASH receipt is written to fin_payments (payment_id) and the invoice balance falls as usual.
CREATE TABLE IF NOT EXISTS fin_online_payments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    invoice_id VARCHAR(64) NOT NULL REFERENCES fin_invoices(id) ON DELETE CASCADE,
    student_no VARCHAR(40) NOT NULL,
    student_name VARCHAR(150) NOT NULL,
    payer_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    payer_role VARCHAR(20) NOT NULL DEFAULT '',
    payer_name VARCHAR(255) NOT NULL DEFAULT '',
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    provider VARCHAR(20) NOT NULL DEFAULT 'bKash',
    environment VARCHAR(10) NOT NULL,
    callback_hash CHAR(64) NOT NULL UNIQUE,
    merchant_invoice_number VARCHAR(64) NOT NULL UNIQUE,
    status VARCHAR(10) NOT NULL DEFAULT 'Created'
        CHECK (status IN ('Created', 'Initiated', 'Completed', 'Failed', 'Cancelled', 'Expired', 'Review')),
    gateway_payment_id VARCHAR(100),
    trx_id VARCHAR(100),
    checkout_url TEXT NOT NULL DEFAULT '',
    payment_id VARCHAR(64) REFERENCES fin_payments(id),
    receipt_number VARCHAR(40),
    status_code VARCHAR(20) NOT NULL DEFAULT '',
    status_message VARCHAR(500) NOT NULL DEFAULT '',
    review_reason VARCHAR(500) NOT NULL DEFAULT '',
    next_check_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS fin_online_payments_gateway_id ON fin_online_payments (provider, gateway_payment_id) WHERE gateway_payment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS fin_online_payments_trx ON fin_online_payments (provider, trx_id) WHERE trx_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS fin_online_payments_open ON fin_online_payments (status, next_check_at);
CREATE INDEX IF NOT EXISTS fin_online_payments_invoice ON fin_online_payments (invoice_id, created_at DESC);

-- Complaints from guardians and students, tracked to a resolution (module "objection").
-- Each complaint keeps a timeline: replies, internal notes, status, assignment and priority changes.
CREATE TABLE IF NOT EXISTS cmp_complaints (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reference_no VARCHAR(40) NOT NULL,
    student_no VARCHAR(40) NOT NULL,
    student_name VARCHAR(150) NOT NULL DEFAULT '',
    raised_by_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    raised_by_role VARCHAR(20) NOT NULL,
    raised_by_name VARCHAR(255) NOT NULL DEFAULT '',
    category VARCHAR(30) NOT NULL,
    subject VARCHAR(200) NOT NULL,
    description TEXT NOT NULL,
    priority VARCHAR(10) NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('LOW', 'NORMAL', 'HIGH', 'URGENT')),
    status VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
    assigned_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    assigned_name VARCHAR(255) NOT NULL DEFAULT '',
    resolution TEXT NOT NULL DEFAULT '',
    rating SMALLINT CHECK (rating BETWEEN 1 AND 5),
    first_response_at TIMESTAMP WITH TIME ZONE,
    resolved_at TIMESTAMP WITH TIME ZONE,
    closed_at TIMESTAMP WITH TIME ZONE,
    last_activity_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, reference_no)
);
CREATE INDEX IF NOT EXISTS idx_cmp_complaints_inst_status ON cmp_complaints(institution_id, status, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS idx_cmp_complaints_raiser ON cmp_complaints(raised_by_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS cmp_complaint_events (
    id VARCHAR(64) PRIMARY KEY,
    complaint_id VARCHAR(64) NOT NULL REFERENCES cmp_complaints(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('CREATED', 'REPLY', 'NOTE', 'STATUS', 'ASSIGN', 'PRIORITY', 'RATING')),
    author_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    author_side VARCHAR(10) NOT NULL CHECK (author_side IN ('RAISER', 'STAFF')),
    author_name VARCHAR(255) NOT NULL DEFAULT '',
    body TEXT NOT NULL DEFAULT '',
    from_value VARCHAR(255),
    to_value VARCHAR(255),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_cmp_events_complaint ON cmp_complaint_events(complaint_id, created_at);

CREATE SEQUENCE IF NOT EXISTS cmp_complaint_seq;

-- Guardian management: what each link between a guardian and a student allows, messages from the
-- school to guardians, and parent-teacher meetings with replies.
ALTER TABLE erp_guardian_links ADD COLUMN IF NOT EXISTS is_primary BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE erp_guardian_links ADD COLUMN IF NOT EXISTS emergency_contact BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE erp_guardian_links ADD COLUMN IF NOT EXISTS can_pickup BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS guardian_messages (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    subject VARCHAR(200) NOT NULL,
    body TEXT NOT NULL,
    audience JSONB NOT NULL DEFAULT '{}'::jsonb,
    audience_label VARCHAR(300) NOT NULL DEFAULT '',
    by_email BOOLEAN NOT NULL DEFAULT FALSE,
    in_app_count INT NOT NULL DEFAULT 0,
    email_count INT NOT NULL DEFAULT 0,
    emailed INT NOT NULL DEFAULT 0,
    email_failed INT NOT NULL DEFAULT 0,
    email_done_at TIMESTAMP WITH TIME ZONE,
    sent_by_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    sent_by_name VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_guardian_messages_inst ON guardian_messages(institution_id, created_at DESC);

CREATE TABLE IF NOT EXISTS guardian_meetings (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    agenda TEXT NOT NULL DEFAULT '',
    starts_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ends_at TIMESTAMP WITH TIME ZONE,
    venue VARCHAR(300) NOT NULL DEFAULT '',
    audience JSONB NOT NULL DEFAULT '{}'::jsonb,
    audience_label VARCHAR(300) NOT NULL DEFAULT '',
    created_by_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    created_by_name VARCHAR(255) NOT NULL DEFAULT '',
    cancelled_at TIMESTAMP WITH TIME ZONE,
    cancel_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_guardian_meetings_inst ON guardian_meetings(institution_id, starts_at DESC);

-- Who was invited (fixed when the meeting is made) and what they answered.
CREATE TABLE IF NOT EXISTS guardian_meeting_invites (
    meeting_id VARCHAR(64) NOT NULL REFERENCES guardian_meetings(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    students TEXT NOT NULL DEFAULT '',
    response VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (response IN ('PENDING', 'YES', 'NO', 'MAYBE')),
    note VARCHAR(500) NOT NULL DEFAULT '',
    responded_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (meeting_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_guardian_meeting_invites_user ON guardian_meeting_invites(user_id);

-- Complaints grow into the grievance cell's cases: challenges against a result, an attendance mark or
-- a payment, appeals against a decision, and cases the voice assistant raised from a call.
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS kind VARCHAR(12) NOT NULL DEFAULT 'COMPLAINT';
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'PORTAL';
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS parent_id VARCHAR(64) REFERENCES cmp_complaints(id) ON DELETE SET NULL;
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS due_on DATE;
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS outcome VARCHAR(10);
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS resolved_by_user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL;
ALTER TABLE cmp_complaints ADD COLUMN IF NOT EXISTS call_session_id VARCHAR(100) NOT NULL DEFAULT '';
ALTER TABLE cmp_complaints DROP CONSTRAINT IF EXISTS cmp_complaints_kind_check;
ALTER TABLE cmp_complaints ADD CONSTRAINT cmp_complaints_kind_check CHECK (kind IN ('COMPLAINT', 'RESULT', 'ATTENDANCE', 'PAYMENT', 'APPEAL'));
ALTER TABLE cmp_complaints DROP CONSTRAINT IF EXISTS cmp_complaints_source_check;
ALTER TABLE cmp_complaints ADD CONSTRAINT cmp_complaints_source_check CHECK (source IN ('PORTAL', 'VOICE_AI'));
ALTER TABLE cmp_complaints DROP CONSTRAINT IF EXISTS cmp_complaints_outcome_check;
ALTER TABLE cmp_complaints ADD CONSTRAINT cmp_complaints_outcome_check CHECK (outcome IS NULL OR outcome IN ('ACCEPTED', 'PARTLY', 'REJECTED'));
CREATE UNIQUE INDEX IF NOT EXISTS idx_cmp_one_appeal ON cmp_complaints(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cmp_complaints_kind ON cmp_complaints(institution_id, kind, status);
ALTER TABLE cmp_complaint_events DROP CONSTRAINT IF EXISTS cmp_complaint_events_kind_check;
ALTER TABLE cmp_complaint_events ADD CONSTRAINT cmp_complaint_events_kind_check
    CHECK (kind IN ('CREATED', 'REPLY', 'NOTE', 'STATUS', 'ASSIGN', 'PRIORITY', 'RATING', 'DUE', 'APPEALED', 'CORRECTED'));
ALTER TABLE cmp_complaint_events DROP CONSTRAINT IF EXISTS cmp_complaint_events_author_side_check;
ALTER TABLE cmp_complaint_events ADD CONSTRAINT cmp_complaint_events_author_side_check CHECK (author_side IN ('RAISER', 'STAFF', 'SYSTEM'));

-- Call-back requests (module "voice-ai"): a caller asked the phone assistant for a person it cannot
-- connect them with. The office rings them back and records each try, so nobody is forgotten.
CREATE SEQUENCE IF NOT EXISTS voice_callback_seq;
CREATE TABLE IF NOT EXISTS voice_callbacks (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reference_no VARCHAR(40) NOT NULL,
    caller_name VARCHAR(150) NOT NULL DEFAULT '',
    caller_phone VARCHAR(30) NOT NULL,
    requested_person VARCHAR(100) NOT NULL,
    reason VARCHAR(1000) NOT NULL DEFAULT '',
    call_session_id VARCHAR(100) NOT NULL DEFAULT '',
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'CANCELLED')),
    closed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, reference_no)
);
CREATE INDEX IF NOT EXISTS idx_voice_callbacks_inst ON voice_callbacks(institution_id, status, created_at);
-- The same caller asking for the same person again is the same request until it is dealt with.
CREATE UNIQUE INDEX IF NOT EXISTS voice_callbacks_one_pending ON voice_callbacks(institution_id, caller_phone, LOWER(requested_person)) WHERE status = 'PENDING';

CREATE TABLE IF NOT EXISTS voice_callback_events (
    id VARCHAR(64) PRIMARY KEY,
    callback_id VARCHAR(64) NOT NULL REFERENCES voice_callbacks(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('REQUESTED', 'REPEATED', 'NO_ANSWER', 'DONE', 'CANCELLED', 'REOPENED')),
    user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    user_name VARCHAR(255) NOT NULL DEFAULT '',
    note VARCHAR(1000) NOT NULL DEFAULT '',
    call_session_id VARCHAR(100) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_voice_callback_events ON voice_callback_events(callback_id, created_at);

-- System monitoring (module "monitoring"). Written by the server about itself; readings, request
-- counts and old errors are cleared after a while (see monitoring.sampler.ts).
CREATE TABLE IF NOT EXISTS mon_samples (
    at TIMESTAMP WITH TIME ZONE NOT NULL,
    instance VARCHAR(100) NOT NULL,
    cpu_percent NUMERIC(5,2),
    mem_used BIGINT NOT NULL,
    mem_total BIGINT NOT NULL,
    disk_used BIGINT,
    disk_total BIGINT,
    process_mem BIGINT NOT NULL,
    loop_lag_ms INTEGER NOT NULL DEFAULT 0,
    db_ms INTEGER,
    db_connections INTEGER,
    live_sockets INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (at, instance)
);

-- Requests counted by the hour. The route is the pattern ("/complaints/:id"), never the real
-- address, so no id or search word is kept. '' means nobody was signed in. ms_n is how many
-- requests finished within n milliseconds but not within the step before it.
CREATE TABLE IF NOT EXISTS mon_api_stats (
    hour TIMESTAMP WITH TIME ZONE NOT NULL,
    institution_id VARCHAR(64) NOT NULL DEFAULT '',
    method VARCHAR(10) NOT NULL,
    route VARCHAR(200) NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    client_errors INTEGER NOT NULL DEFAULT 0,
    server_errors INTEGER NOT NULL DEFAULT 0,
    total_ms BIGINT NOT NULL DEFAULT 0,
    max_ms INTEGER NOT NULL DEFAULT 0,
    ms_50 INTEGER NOT NULL DEFAULT 0,
    ms_100 INTEGER NOT NULL DEFAULT 0,
    ms_250 INTEGER NOT NULL DEFAULT 0,
    ms_500 INTEGER NOT NULL DEFAULT 0,
    ms_1000 INTEGER NOT NULL DEFAULT 0,
    ms_2500 INTEGER NOT NULL DEFAULT 0,
    ms_5000 INTEGER NOT NULL DEFAULT 0,
    ms_10000 INTEGER NOT NULL DEFAULT 0,
    ms_more INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (hour, institution_id, method, route)
);
CREATE INDEX IF NOT EXISTS idx_mon_api_stats_inst ON mon_api_stats(institution_id, hour);

-- The same failure is one row however often it happens. institution_id is empty for background jobs
-- and for requests nobody was signed in for.
CREATE TABLE IF NOT EXISTS mon_errors (
    id VARCHAR(64) PRIMARY KEY,
    fingerprint VARCHAR(64) NOT NULL UNIQUE,
    institution_id VARCHAR(64) REFERENCES erp_tenants(id) ON DELETE CASCADE,
    source VARCHAR(5) NOT NULL CHECK (source IN ('API', 'JOB')),
    place VARCHAR(220) NOT NULL,
    message VARCHAR(600) NOT NULL,
    stack TEXT NOT NULL DEFAULT '',
    http_status INTEGER,
    reference VARCHAR(80) NOT NULL DEFAULT '',
    times INTEGER NOT NULL DEFAULT 1,
    first_at TIMESTAMP WITH TIME ZONE NOT NULL,
    last_at TIMESTAMP WITH TIME ZONE NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'RESOLVED')),
    came_back INTEGER NOT NULL DEFAULT 0,
    resolved_at TIMESTAMP WITH TIME ZONE,
    resolved_by VARCHAR(255) NOT NULL DEFAULT '',
    note VARCHAR(500) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_mon_errors_list ON mon_errors(status, last_at DESC);
CREATE INDEX IF NOT EXISTS idx_mon_errors_inst ON mon_errors(institution_id, status, last_at DESC);

CREATE TABLE IF NOT EXISTS mon_jobs (
    name VARCHAR(60) PRIMARY KEY,
    label VARCHAR(120) NOT NULL,
    about VARCHAR(300) NOT NULL DEFAULT '',
    every_seconds INTEGER NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    registered_at TIMESTAMP WITH TIME ZONE NOT NULL,
    running_since TIMESTAMP WITH TIME ZONE,
    last_started_at TIMESTAMP WITH TIME ZONE,
    last_finished_at TIMESTAMP WITH TIME ZONE,
    last_ok_at TIMESTAMP WITH TIME ZONE,
    last_ms INTEGER,
    last_ok BOOLEAN,
    last_error VARCHAR(600) NOT NULL DEFAULT '',
    last_error_at TIMESTAMP WITH TIME ZONE,
    failures_in_row INTEGER NOT NULL DEFAULT 0,
    runs BIGINT NOT NULL DEFAULT 0,
    failures BIGINT NOT NULL DEFAULT 0
);

-- A service that stopped answering, a job that keeps failing, or a disk that is almost full: from
-- when, until when. One open row for each.
CREATE TABLE IF NOT EXISTS mon_incidents (
    id VARCHAR(64) PRIMARY KEY,
    subject VARCHAR(80) NOT NULL,
    label VARCHAR(150) NOT NULL,
    detail VARCHAR(600) NOT NULL DEFAULT '',
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ended_at TIMESTAMP WITH TIME ZONE
);
CREATE UNIQUE INDEX IF NOT EXISTS mon_incidents_one_open ON mon_incidents(subject) WHERE ended_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_mon_incidents_started ON mon_incidents(started_at DESC);

-- ---- Module 29: Dynamic Workflow Engine ------------------------------------------------------
-- The flow of an application (app_flows) also holds: a condition and a time limit for each step
-- (inside steps), what happens when the decision is late (options), and whether an action that
-- could be done at once, such as a fee waiver, must be asked for and approved first (gate).
ALTER TABLE app_flows ADD COLUMN IF NOT EXISTS options JSONB NOT NULL DEFAULT '{}';
ALTER TABLE app_flows ADD COLUMN IF NOT EXISTS gate JSONB NOT NULL DEFAULT '{}';

-- facts are the values conditions look at (days, amount, answers). payload is what an approval
-- carries out, for example the admission form; it is emptied once the application is closed.
ALTER TABLE app_applications ADD COLUMN IF NOT EXISTS type_label VARCHAR(150) NOT NULL DEFAULT '';
ALTER TABLE app_applications ADD COLUMN IF NOT EXISTS facts JSONB NOT NULL DEFAULT '{}';
ALTER TABLE app_applications ADD COLUMN IF NOT EXISTS payload JSONB;
ALTER TABLE app_applications ADD COLUMN IF NOT EXISTS student_no VARCHAR(64);

ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS due_hours INTEGER CHECK (due_hours > 0);
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS due_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS on_overdue VARCHAR(10) NOT NULL DEFAULT 'REMIND' CHECK (on_overdue IN ('REMIND', 'TELL', 'ESCALATE', 'SKIP'));
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS overdue_target_type VARCHAR(10);
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS overdue_target VARCHAR(150);
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS overdue_target_name VARCHAR(150) NOT NULL DEFAULT '';
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS overdue_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS next_reminder_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE app_steps ADD COLUMN IF NOT EXISTS reminders INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS app_steps_due ON app_steps (due_at) WHERE status = 'PENDING' AND due_at IS NOT NULL;

-- Automation rules read each event once. What happened before rules existed is not acted on.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'app_events' AND column_name = 'rules_at') THEN
        ALTER TABLE app_events ADD COLUMN rules_at TIMESTAMP WITH TIME ZONE;
        UPDATE app_events SET rules_at = NOW();
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS app_events_rules ON app_events (created_at) WHERE rules_at IS NULL;

-- A kind of request an institution designs itself: its questions, who may send it and who decides.
-- Its steps are in app_flows under the application type 'WF:<id>'.
CREATE TABLE IF NOT EXISTS wf_definitions (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    icon VARCHAR(16) NOT NULL DEFAULT '📄',
    description VARCHAR(500) NOT NULL DEFAULT '',
    category VARCHAR(12) NOT NULL DEFAULT 'GENERAL' CHECK (category IN ('GENERAL', 'ADMISSION', 'LEAVE', 'PAYMENT', 'CERTIFICATE')),
    status VARCHAR(8) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED')),
    starters JSONB NOT NULL DEFAULT '[]',
    fields JSONB NOT NULL DEFAULT '[]',
    document JSONB,
    decision JSONB NOT NULL DEFAULT '{}',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS wf_definitions_name ON wf_definitions (institution_id, LOWER(name));

-- One request made through such a workflow. The questions and answers as they were are on its application.
CREATE TABLE IF NOT EXISTS wf_requests (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    workflow_id VARCHAR(64) NOT NULL REFERENCES wf_definitions(id),
    application_id VARCHAR(64) REFERENCES app_applications(id) ON DELETE CASCADE,
    parent_application_id VARCHAR(64) REFERENCES app_applications(id) ON DELETE SET NULL,
    student_no VARCHAR(64),
    answers JSONB NOT NULL DEFAULT '{}',
    document_name VARCHAR(200) NOT NULL DEFAULT '',
    document_type VARCHAR(100) NOT NULL DEFAULT '',
    document BYTEA,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS wf_requests_workflow ON wf_requests (workflow_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wf_requests_student ON wf_requests (institution_id, LOWER(student_no), created_at DESC);

-- "When this happens, do that", for requests and for overdue fees.
CREATE TABLE IF NOT EXISTS wf_rules (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    trigger VARCHAR(20) NOT NULL CHECK (trigger IN ('SUBMITTED', 'STEP_DONE', 'DECLINED', 'OVERDUE', 'APPROVED', 'REJECTED', 'CANCELLED', 'COMPLETED', 'INVOICE_OVERDUE')),
    application_type VARCHAR(40),
    condition JSONB,
    days_late INTEGER,
    actions JSONB NOT NULL DEFAULT '[]',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    active_since TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS wf_rules_tenant ON wf_rules (institution_id, trigger) WHERE is_active;

-- Each time a rule ran, once for each thing it ran on.
CREATE TABLE IF NOT EXISTS wf_rule_runs (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    rule_id VARCHAR(64) NOT NULL REFERENCES wf_rules(id) ON DELETE CASCADE,
    subject_key VARCHAR(150) NOT NULL,
    application_id VARCHAR(64) REFERENCES app_applications(id) ON DELETE CASCADE,
    subject VARCHAR(200) NOT NULL DEFAULT '',
    status VARCHAR(8) NOT NULL CHECK (status IN ('RUNNING', 'DONE', 'FAILED')),
    detail VARCHAR(1000) NOT NULL DEFAULT '',
    ran_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (rule_id, subject_key)
);
CREATE INDEX IF NOT EXISTS wf_rule_runs_recent ON wf_rule_runs (institution_id, ran_at DESC);
-- One thing can ring several people's bells; dealing with it clears them all.
CREATE INDEX IF NOT EXISTS erp_user_notifications_ref ON erp_user_notifications (ref_key) WHERE read_at IS NULL;

-- ---- Database backups ------------------------------------------------------------------------
-- Each copy of the whole database that was made or tried. The files are outside the database.
CREATE TABLE IF NOT EXISTS sys_backups (
    id VARCHAR(64) PRIMARY KEY,
    kind VARCHAR(8) NOT NULL CHECK (kind IN ('DAILY', 'MANUAL')),
    status VARCHAR(8) NOT NULL CHECK (status IN ('RUNNING', 'DONE', 'FAILED', 'STOPPED')),
    instance VARCHAR(100) NOT NULL,
    asked_by VARCHAR(255) NOT NULL DEFAULT '',
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE,
    folder VARCHAR(1000) NOT NULL,
    file_name VARCHAR(100) NOT NULL,
    bytes BIGINT,
    sha256 VARCHAR(64) NOT NULL DEFAULT '',
    database_bytes BIGINT,
    error VARCHAR(1000) NOT NULL DEFAULT '',
    copied_at TIMESTAMP WITH TIME ZONE,
    copy_error VARCHAR(500) NOT NULL DEFAULT '',
    deleted_at TIMESTAMP WITH TIME ZONE
);
-- One at a time, however many servers there are.
CREATE UNIQUE INDEX IF NOT EXISTS sys_backups_one_running ON sys_backups (status) WHERE status = 'RUNNING';
CREATE INDEX IF NOT EXISTS sys_backups_recent ON sys_backups (started_at DESC);

-- ---- Module 27: Security Center --------------------------------------------------------------
-- Two-step sign-in: the app's secret (encrypted), the last half minute whose code was used, and
-- hashes of the recovery codes left. A secret waits in two_step_waiting until a first code proves it.
ALTER TABLE erp_users ADD COLUMN IF NOT EXISTS two_step_on_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE erp_users ADD COLUMN IF NOT EXISTS two_step_secret TEXT NOT NULL DEFAULT '';
ALTER TABLE erp_users ADD COLUMN IF NOT EXISTS two_step_waiting TEXT NOT NULL DEFAULT '';
ALTER TABLE erp_users ADD COLUMN IF NOT EXISTS two_step_last BIGINT NOT NULL DEFAULT 0;
ALTER TABLE erp_users ADD COLUMN IF NOT EXISTS two_step_codes TEXT[] NOT NULL DEFAULT '{}';
-- Sessions from before this moment are over.
ALTER TABLE erp_users ADD COLUMN IF NOT EXISTS signed_out_at TIMESTAMP WITH TIME ZONE;
-- The sign-in history of an institution.
CREATE INDEX IF NOT EXISTS erp_audit_sign_ins ON erp_audit_log (institution_id, created_at DESC) WHERE entity_type = 'Session';

-- "Forgot password?" links. Only a hash is kept, so this table opens no account. email is where the
-- link went: after the address changes, an older link no longer works.
CREATE TABLE IF NOT EXISTS erp_password_links (
    token_hash VARCHAR(64) PRIMARY KEY,
    user_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    email VARCHAR(255) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    used_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS erp_password_links_user ON erp_password_links (user_id, created_at);

-- ---- Module 06: exam timetable, seat plan, retakes and improvements ---------------------------
ALTER TABLE acad_assessments ADD COLUMN IF NOT EXISTS starts_at TIME;
ALTER TABLE acad_assessments ADD COLUMN IF NOT EXISTS ends_at TIME;
-- Students see the timetable and their seats only after these are set.
ALTER TABLE acad_exams ADD COLUMN IF NOT EXISTS schedule_published_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE acad_exams ADD COLUMN IF NOT EXISTS seats_published_at TIMESTAMP WITH TIME ZONE;

CREATE TABLE IF NOT EXISTS exam_rooms (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(60) NOT NULL,
    building VARCHAR(100) NOT NULL DEFAULT '',
    row_count SMALLINT NOT NULL CHECK (row_count BETWEEN 1 AND 40),
    column_count SMALLINT NOT NULL CHECK (column_count BETWEEN 1 AND 30),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS exam_rooms_unique_name ON exam_rooms (institution_id, LOWER(name));

-- A sitting is one exam, day and starting time. Several papers sit together.
CREATE TABLE IF NOT EXISTS exam_seats (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    exam_id VARCHAR(64) NOT NULL REFERENCES acad_exams(id) ON DELETE CASCADE,
    exam_date DATE NOT NULL,
    starts_at TIME NOT NULL,
    assessment_id VARCHAR(64) NOT NULL REFERENCES acad_assessments(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    room_id VARCHAR(64) NOT NULL REFERENCES exam_rooms(id) ON DELETE CASCADE,
    row_no SMALLINT NOT NULL,
    column_no SMALLINT NOT NULL,
    UNIQUE (exam_id, exam_date, starts_at, room_id, row_no, column_no),
    UNIQUE (exam_id, exam_date, starts_at, student_id)
);
CREATE INDEX IF NOT EXISTS exam_seats_by_student ON exam_seats (student_id);
CREATE INDEX IF NOT EXISTS exam_seats_by_room ON exam_seats (room_id, exam_date);

CREATE TABLE IF NOT EXISTS exam_invigilators (
    exam_id VARCHAR(64) NOT NULL REFERENCES acad_exams(id) ON DELETE CASCADE,
    exam_date DATE NOT NULL,
    starts_at TIME NOT NULL,
    room_id VARCHAR(64) NOT NULL REFERENCES exam_rooms(id) ON DELETE CASCADE,
    teacher_id VARCHAR(64) NOT NULL REFERENCES acad_teachers(id) ON DELETE CASCADE,
    PRIMARY KEY (exam_id, exam_date, starts_at, teacher_id)
);

-- What an institution allows. No row: the defaults.
CREATE TABLE IF NOT EXISTS exam_resit_rules (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    is_open BOOLEAN NOT NULL DEFAULT TRUE,
    allow_improvement BOOLEAN NOT NULL DEFAULT TRUE,
    -- The best grade point a retake can give. NULL: no limit.
    retake_max_point NUMERIC(4,2),
    -- Only results below this grade point may be improved. NULL: any below the top grade.
    improve_below_point NUMERIC(4,2),
    max_times SMALLINT NOT NULL DEFAULT 2 CHECK (max_times BETWEEN 1 AND 10),
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- A course sat again: RETAKE after failing, IMPROVEMENT after passing. percent is the new result out of 100.
CREATE TABLE IF NOT EXISTS exam_resits (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    kind VARCHAR(12) NOT NULL CHECK (kind IN ('RETAKE', 'IMPROVEMENT')),
    status VARCHAR(10) NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'APPROVED', 'REJECTED', 'CANCELLED', 'DONE')),
    reason VARCHAR(500) NOT NULL DEFAULT '',
    old_percent NUMERIC(5,2) NOT NULL,
    percent NUMERIC(5,2) CHECK (percent BETWEEN 0 AND 100),
    was_absent BOOLEAN NOT NULL DEFAULT FALSE,
    exam_date DATE,
    starts_at TIME,
    venue VARCHAR(100) NOT NULL DEFAULT '',
    note VARCHAR(500) NOT NULL DEFAULT '',
    requested_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    result_by VARCHAR(255) NOT NULL DEFAULT '',
    result_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS exam_resits_one_open ON exam_resits (student_id, class_id) WHERE status IN ('REQUESTED', 'APPROVED');
CREATE INDEX IF NOT EXISTS exam_resits_by_class ON exam_resits (class_id) WHERE status = 'DONE';
CREATE INDEX IF NOT EXISTS exam_resits_by_tenant ON exam_resits (institution_id, created_at DESC);

-- ============================================================================================
-- Module 21: certificates. A template holds the words; a certificate keeps its own copy of them, is
-- signed by its signatories, sealed with the institution's key, and can be checked by anyone with its code.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS cert_signatories (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    designation VARCHAR(150) NOT NULL,
    -- With an account the person signs here themself; without one, they sign the printed paper.
    user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    signature BYTEA,
    signature_type VARCHAR(20) NOT NULL DEFAULT '',
    valid_until DATE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cert_signatories_by_tenant ON cert_signatories (institution_id);

CREATE TABLE IF NOT EXISTS cert_templates (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    title VARCHAR(150) NOT NULL,
    body VARCHAR(3000) NOT NULL,
    layout VARCHAR(10) NOT NULL DEFAULT 'LANDSCAPE' CHECK (layout IN ('LANDSCAPE', 'PORTRAIT')),
    colour VARCHAR(10) NOT NULL DEFAULT 'BLUE' CHECK (colour IN ('BLUE', 'GREEN', 'MAROON', 'GOLD', 'BLACK')),
    signatory_ids JSONB NOT NULL DEFAULT '[]',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS cert_templates_unique_name ON cert_templates (institution_id, LOWER(name));

-- Signing keys. A retired key still proves what was sealed with it.
CREATE TABLE IF NOT EXISTS cert_keys (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    public_key TEXT NOT NULL,
    private_key TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    retired_at TIMESTAMP WITH TIME ZONE
);
CREATE UNIQUE INDEX IF NOT EXISTS cert_keys_one_active ON cert_keys (institution_id) WHERE retired_at IS NULL;

CREATE TABLE IF NOT EXISTS cert_certificates (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    template_id VARCHAR(64) REFERENCES cert_templates(id) ON DELETE SET NULL,
    serial_year SMALLINT NOT NULL,
    serial_no INTEGER NOT NULL,
    code VARCHAR(12) NOT NULL UNIQUE,
    student_id VARCHAR(64) REFERENCES acad_students(id) ON DELETE SET NULL,
    holder_name VARCHAR(150) NOT NULL,
    holder_no VARCHAR(64) NOT NULL DEFAULT '',
    title VARCHAR(150) NOT NULL,
    body VARCHAR(4000) NOT NULL,
    layout VARCHAR(10) NOT NULL,
    colour VARCHAR(10) NOT NULL,
    issued_on DATE NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'ISSUED', 'REVOKED', 'CANCELLED')),
    status_note VARCHAR(500) NOT NULL DEFAULT '',
    key_id VARCHAR(64) REFERENCES cert_keys(id) ON DELETE SET NULL,
    seal TEXT,
    issued_at TIMESTAMP WITH TIME ZONE,
    request_id VARCHAR(64) REFERENCES student_requests(id) ON DELETE SET NULL,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, serial_year, serial_no)
);
CREATE INDEX IF NOT EXISTS cert_certificates_by_tenant ON cert_certificates (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS cert_certificates_by_student ON cert_certificates (student_id) WHERE student_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS cert_signatures (
    certificate_id VARCHAR(64) NOT NULL REFERENCES cert_certificates(id) ON DELETE CASCADE,
    position SMALLINT NOT NULL,
    signatory_id VARCHAR(64) REFERENCES cert_signatories(id) ON DELETE SET NULL,
    name VARCHAR(150) NOT NULL,
    designation VARCHAR(150) NOT NULL,
    on_paper BOOLEAN NOT NULL DEFAULT FALSE,
    signed_at TIMESTAMP WITH TIME ZONE,
    PRIMARY KEY (certificate_id, position)
);
CREATE INDEX IF NOT EXISTS cert_signatures_waiting ON cert_signatures (signatory_id) WHERE signed_at IS NULL AND NOT on_paper;

-- Each time somebody checked a code. Who it was is not kept.
CREATE TABLE IF NOT EXISTS cert_checks (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    certificate_id VARCHAR(64) NOT NULL REFERENCES cert_certificates(id) ON DELETE CASCADE,
    via VARCHAR(5) NOT NULL CHECK (via IN ('QR', 'CODE')),
    result VARCHAR(10) NOT NULL,
    checked_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cert_checks_by_certificate ON cert_checks (certificate_id, checked_at DESC);

-- ============================================================================================
-- Module 22: documents. A document belongs to a student, a teacher or a department, and keeps every
-- version of its file.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS doc_documents (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    owner_kind VARCHAR(10) NOT NULL CHECK (owner_kind IN ('STUDENT', 'TEACHER', 'DEPARTMENT', 'OFFICE')),
    student_id VARCHAR(64) REFERENCES acad_students(id) ON DELETE CASCADE,
    teacher_id VARCHAR(64) REFERENCES acad_teachers(id) ON DELETE CASCADE,
    department_id VARCHAR(64) REFERENCES acad_departments(id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    category VARCHAR(60) NOT NULL DEFAULT '',
    note VARCHAR(1000) NOT NULL DEFAULT '',
    -- The student or teacher it belongs to sees it too.
    is_shared BOOLEAN NOT NULL DEFAULT FALSE,
    expires_on DATE,
    current_version INTEGER NOT NULL DEFAULT 1,
    archived_at TIMESTAMP WITH TIME ZONE,
    archived_by VARCHAR(255) NOT NULL DEFAULT '',
    archive_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK ((owner_kind = 'STUDENT') = (student_id IS NOT NULL) AND (owner_kind = 'TEACHER') = (teacher_id IS NOT NULL) AND (owner_kind = 'DEPARTMENT') = (department_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS doc_documents_by_tenant ON doc_documents (institution_id, owner_kind, updated_at DESC);
CREATE INDEX IF NOT EXISTS doc_documents_by_student ON doc_documents (student_id) WHERE student_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS doc_documents_by_teacher ON doc_documents (teacher_id) WHERE teacher_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS doc_versions (
    document_id VARCHAR(64) NOT NULL REFERENCES doc_documents(id) ON DELETE CASCADE,
    version_no INTEGER NOT NULL,
    institution_id VARCHAR(64) NOT NULL,
    file_name VARCHAR(200) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 CHAR(64) NOT NULL,
    content BYTEA NOT NULL,
    note VARCHAR(500) NOT NULL DEFAULT '',
    uploaded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (document_id, version_no)
);

-- ============================================================================================
-- Module 11: scholarships. A sponsor gives money, a program offers it, and an award puts it in the
-- books: as waivers on the student's invoices, or as payments to the student.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS sch_sponsors (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    kind VARCHAR(12) NOT NULL DEFAULT 'OTHER',
    contact_name VARCHAR(150) NOT NULL DEFAULT '',
    email VARCHAR(255),
    phone VARCHAR(30),
    note VARCHAR(1000) NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS sch_sponsors_one_name ON sch_sponsors (institution_id, LOWER(name));

CREATE TABLE IF NOT EXISTS sch_funds (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    sponsor_id VARCHAR(64) NOT NULL REFERENCES sch_sponsors(id) ON DELETE CASCADE,
    amount NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    received_on DATE NOT NULL,
    method VARCHAR(10) NOT NULL,
    reference VARCHAR(100) NOT NULL DEFAULT '',
    note VARCHAR(500) NOT NULL DEFAULT '',
    recorded_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    cancelled_at TIMESTAMP WITH TIME ZONE,
    cancel_reason VARCHAR(500) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sch_funds_by_sponsor ON sch_funds (sponsor_id);

CREATE TABLE IF NOT EXISTS sch_programs (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    kind VARCHAR(12) NOT NULL,
    sponsor_id VARCHAR(64) REFERENCES sch_sponsors(id) ON DELETE SET NULL,
    description VARCHAR(2000) NOT NULL DEFAULT '',
    award_type VARCHAR(8) NOT NULL CHECK (award_type IN ('PERCENT', 'AMOUNT', 'PAYMENT')),
    award_value NUMERIC(12,2) NOT NULL CHECK (award_value > 0),
    instalments INTEGER NOT NULL DEFAULT 1,
    -- Fee categories a waiver looks at; none means every fee.
    covers TEXT[] NOT NULL DEFAULT '{}',
    seats INTEGER,
    opens_on DATE NOT NULL,
    closes_on DATE,
    min_cgpa NUMERIC(4,2),
    min_attendance INTEGER,
    max_income NUMERIC(12,2),
    study_ids TEXT[] NOT NULL DEFAULT '{}',
    only_one BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(6) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'OPEN', 'CLOSED')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sch_programs_by_tenant ON sch_programs (institution_id, status);
ALTER TABLE student_requests ADD COLUMN IF NOT EXISTS scholarship_id VARCHAR(64) REFERENCES sch_programs(id) ON DELETE SET NULL;
-- How the student stood against each rule on the day of applying.
ALTER TABLE student_requests ADD COLUMN IF NOT EXISTS eligibility JSONB;

CREATE TABLE IF NOT EXISTS sch_awards (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    program_id VARCHAR(64) REFERENCES sch_programs(id) ON DELETE SET NULL,
    program_name VARCHAR(150) NOT NULL,
    sponsor_id VARCHAR(64) REFERENCES sch_sponsors(id) ON DELETE SET NULL,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    request_id VARCHAR(64) REFERENCES student_requests(id) ON DELETE SET NULL,
    award_type VARCHAR(8) NOT NULL CHECK (award_type IN ('PERCENT', 'AMOUNT', 'PAYMENT')),
    award_value NUMERIC(12,2) NOT NULL,
    covers TEXT[] NOT NULL DEFAULT '{}',
    ends_on DATE,
    note VARCHAR(500) NOT NULL DEFAULT '',
    -- ACTIVE: something is still to come. USED: all of it was given. ENDED: stopped by a person.
    status VARCHAR(6) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'USED', 'ENDED')),
    ended_at TIMESTAMP WITH TIME ZONE,
    end_reason VARCHAR(500) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS sch_awards_by_tenant ON sch_awards (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sch_awards_by_student ON sch_awards (student_id);
CREATE INDEX IF NOT EXISTS sch_awards_by_program ON sch_awards (program_id);

CREATE TABLE IF NOT EXISTS sch_waivers (
    id VARCHAR(64) PRIMARY KEY,
    award_id VARCHAR(64) NOT NULL REFERENCES sch_awards(id) ON DELETE CASCADE,
    invoice_id VARCHAR(64) NOT NULL REFERENCES fin_invoices(id) ON DELETE CASCADE,
    adjustment_id VARCHAR(64) NOT NULL REFERENCES fin_adjustments(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (award_id, invoice_id)
);
CREATE INDEX IF NOT EXISTS sch_waivers_by_invoice ON sch_waivers (invoice_id);

CREATE TABLE IF NOT EXISTS sch_payments (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    award_id VARCHAR(64) NOT NULL REFERENCES sch_awards(id) ON DELETE CASCADE,
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    due_on DATE NOT NULL,
    status VARCHAR(9) NOT NULL DEFAULT 'DUE' CHECK (status IN ('DUE', 'PAID', 'CANCELLED')),
    method VARCHAR(10) NOT NULL DEFAULT '',
    reference VARCHAR(100) NOT NULL DEFAULT '',
    paid_on DATE,
    paid_by VARCHAR(255) NOT NULL DEFAULT '',
    paid_at TIMESTAMP WITH TIME ZONE,
    note VARCHAR(500) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sch_payments_by_award ON sch_payments (award_id);
CREATE INDEX IF NOT EXISTS sch_payments_due ON sch_payments (institution_id, status, due_on);

-- ============================================================================================
-- Module 14: voting. The roll says who may vote and who has; a secret paper has no name, account
-- or time on it, so the two cannot be put together from these tables.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS vote_ballots (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL CHECK (kind IN ('STUDENT_ELECTION', 'TEACHER_ELECTION', 'REFERENDUM', 'SURVEY')),
    title VARCHAR(200) NOT NULL,
    description VARCHAR(4000) NOT NULL DEFAULT '',
    audience JSONB NOT NULL,
    opens_at TIMESTAMP WITH TIME ZONE NOT NULL,
    closes_at TIMESTAMP WITH TIME ZONE NOT NULL,
    is_secret BOOLEAN NOT NULL DEFAULT TRUE,
    quorum INTEGER,
    pass_percent INTEGER,
    status VARCHAR(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'CANCELLED')),
    status_note VARCHAR(600) NOT NULL DEFAULT '',
    -- A fingerprint of all papers, set when the closed ballot is first counted.
    seal CHAR(64),
    results_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS vote_ballots_by_tenant ON vote_ballots (institution_id, created_at DESC);

CREATE TABLE IF NOT EXISTS vote_questions (
    id VARCHAR(64) PRIMARY KEY,
    ballot_id VARCHAR(64) NOT NULL REFERENCES vote_ballots(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    body VARCHAR(500) NOT NULL,
    kind VARCHAR(6) NOT NULL CHECK (kind IN ('CHOICE', 'RATING', 'TEXT')),
    max_choices INTEGER NOT NULL DEFAULT 1,
    is_required BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS vote_questions_by_ballot ON vote_questions (ballot_id, position);

CREATE TABLE IF NOT EXISTS vote_options (
    id VARCHAR(64) PRIMARY KEY,
    question_id VARCHAR(64) NOT NULL REFERENCES vote_questions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    label VARCHAR(200) NOT NULL,
    detail VARCHAR(2000) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS vote_options_by_question ON vote_options (question_id, position);

CREATE TABLE IF NOT EXISTS vote_roll (
    ballot_id VARCHAR(64) NOT NULL REFERENCES vote_ballots(id) ON DELETE CASCADE,
    -- No reference: a deleted account must not change how many people voted.
    user_id VARCHAR(64) NOT NULL,
    has_voted BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (ballot_id, user_id)
);
CREATE INDEX IF NOT EXISTS vote_roll_by_user ON vote_roll (user_id);

CREATE TABLE IF NOT EXISTS vote_papers (
    id UUID PRIMARY KEY,
    ballot_id VARCHAR(64) NOT NULL REFERENCES vote_ballots(id) ON DELETE CASCADE,
    receipt_hash CHAR(64) NOT NULL,
    -- Only for a survey that asks with names, and says so.
    user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS vote_papers_by_ballot ON vote_papers (ballot_id, receipt_hash);

CREATE TABLE IF NOT EXISTS vote_answers (
    id UUID PRIMARY KEY,
    paper_id UUID NOT NULL REFERENCES vote_papers(id) ON DELETE CASCADE,
    question_id VARCHAR(64) NOT NULL REFERENCES vote_questions(id) ON DELETE CASCADE,
    option_id VARCHAR(64) REFERENCES vote_options(id) ON DELETE CASCADE,
    rating INTEGER CHECK (rating BETWEEN 1 AND 5),
    body VARCHAR(2000) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS vote_answers_by_paper ON vote_answers (paper_id);
CREATE INDEX IF NOT EXISTS vote_answers_by_question ON vote_answers (question_id);

-- ============================================================================================
-- Module 18: transport. Buses, drivers, routes with stops, passes, and trips with the bus's places.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS trn_buses (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    reg_no VARCHAR(40) NOT NULL,
    name VARCHAR(60) NOT NULL DEFAULT '',
    kind VARCHAR(10) NOT NULL DEFAULT 'BUS',
    model VARCHAR(80) NOT NULL DEFAULT '',
    capacity INTEGER NOT NULL CHECK (capacity > 0),
    status VARCHAR(8) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'WORKSHOP', 'RETIRED')),
    insurance_until DATE,
    fitness_until DATE,
    tax_until DATE,
    permit_until DATE,
    note VARCHAR(500) NOT NULL DEFAULT '',
    -- The fingerprint of the key a GPS device sends; the key itself is never kept.
    device_hash CHAR(64) UNIQUE,
    device_name VARCHAR(80) NOT NULL DEFAULT '',
    device_seen_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (institution_id, reg_no)
);

CREATE TABLE IF NOT EXISTS trn_drivers (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    job VARCHAR(6) NOT NULL DEFAULT 'DRIVER' CHECK (job IN ('DRIVER', 'HELPER')),
    phone VARCHAR(30),
    licence_no VARCHAR(40) NOT NULL DEFAULT '',
    licence_until DATE,
    user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    note VARCHAR(500) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS trn_drivers_by_tenant ON trn_drivers (institution_id);
CREATE INDEX IF NOT EXISTS trn_drivers_by_user ON trn_drivers (user_id) WHERE user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS trn_routes (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    note VARCHAR(500) NOT NULL DEFAULT '',
    fare NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (fare >= 0),
    -- 0 is Sunday.
    days INTEGER[] NOT NULL DEFAULT '{0,1,2,3,4}',
    bus_id VARCHAR(64) REFERENCES trn_buses(id) ON DELETE SET NULL,
    driver_id VARCHAR(64) REFERENCES trn_drivers(id) ON DELETE SET NULL,
    helper_id VARCHAR(64) REFERENCES trn_drivers(id) ON DELETE SET NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS trn_routes_by_tenant ON trn_routes (institution_id);

-- In the order of the way to campus.
CREATE TABLE IF NOT EXISTS trn_stops (
    id VARCHAR(64) PRIMARY KEY,
    route_id VARCHAR(64) NOT NULL REFERENCES trn_routes(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    name VARCHAR(100) NOT NULL,
    to_campus_at TIME,
    from_campus_at TIME,
    fare NUMERIC(10,2),
    lat NUMERIC(9,6),
    lng NUMERIC(9,6)
);
CREATE INDEX IF NOT EXISTS trn_stops_by_route ON trn_stops (route_id, position);

CREATE TABLE IF NOT EXISTS trn_passes (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL UNIQUE,
    student_id VARCHAR(64) REFERENCES acad_students(id) ON DELETE CASCADE,
    teacher_id VARCHAR(64) REFERENCES acad_teachers(id) ON DELETE CASCADE,
    route_id VARCHAR(64) NOT NULL REFERENCES trn_routes(id) ON DELETE CASCADE,
    stop_id VARCHAR(64) NOT NULL REFERENCES trn_stops(id) ON DELETE CASCADE,
    valid_from DATE NOT NULL,
    valid_to DATE NOT NULL,
    status VARCHAR(9) NOT NULL CHECK (status IN ('ASKED', 'ACTIVE', 'REJECTED', 'CANCELLED')),
    fee NUMERIC(10,2) NOT NULL DEFAULT 0,
    invoice_id VARCHAR(64) REFERENCES fin_invoices(id) ON DELETE SET NULL,
    note VARCHAR(300) NOT NULL DEFAULT '',
    reason VARCHAR(300) NOT NULL DEFAULT '',
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK ((student_id IS NULL) <> (teacher_id IS NULL))
);
CREATE INDEX IF NOT EXISTS trn_passes_by_route ON trn_passes (route_id, status, valid_to);
CREATE INDEX IF NOT EXISTS trn_passes_by_student ON trn_passes (student_id);

CREATE TABLE IF NOT EXISTS trn_trips (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    route_id VARCHAR(64) NOT NULL REFERENCES trn_routes(id) ON DELETE CASCADE,
    bus_id VARCHAR(64) REFERENCES trn_buses(id) ON DELETE SET NULL,
    driver_id VARCHAR(64) REFERENCES trn_drivers(id) ON DELETE SET NULL,
    direction VARCHAR(11) NOT NULL CHECK (direction IN ('TO_CAMPUS', 'FROM_CAMPUS')),
    trip_on DATE NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    started_by VARCHAR(255) NOT NULL DEFAULT '',
    ended_at TIMESTAMP WITH TIME ZONE,
    note VARCHAR(300) NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS trn_trips_by_tenant ON trn_trips (institution_id, trip_on DESC);
CREATE UNIQUE INDEX IF NOT EXISTS trn_trips_one_open ON trn_trips (bus_id) WHERE ended_at IS NULL;

CREATE TABLE IF NOT EXISTS trn_positions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    trip_id VARCHAR(64) NOT NULL REFERENCES trn_trips(id) ON DELETE CASCADE,
    lat NUMERIC(9,6) NOT NULL,
    lng NUMERIC(9,6) NOT NULL,
    speed NUMERIC(5,1),
    at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS trn_positions_by_trip ON trn_positions (trip_id, at DESC);

CREATE TABLE IF NOT EXISTS trn_boardings (
    trip_id VARCHAR(64) NOT NULL REFERENCES trn_trips(id) ON DELETE CASCADE,
    pass_id VARCHAR(64) NOT NULL REFERENCES trn_passes(id) ON DELETE CASCADE,
    at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (trip_id, pass_id)
);

-- ============================================================================================
-- Module 16, the rest of HR: attendance of employees, reviews, promotions and recruitment.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS hr_work_settings (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    starts_at TIME NOT NULL DEFAULT '09:00',
    ends_at TIME NOT NULL DEFAULT '17:00',
    grace_minutes INTEGER NOT NULL DEFAULT 15,
    self_sign_in BOOLEAN NOT NULL DEFAULT FALSE,
    -- Where people may sign in from; empty: anywhere.
    office_ips VARCHAR(500) NOT NULL DEFAULT '',
    -- Absent days are cut from the pay of the month.
    deduct_absence BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS hr_attendance (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    person_type VARCHAR(10) NOT NULL CHECK (person_type IN ('TEACHER', 'STAFF')),
    person_id VARCHAR(64) NOT NULL,
    day DATE NOT NULL,
    status VARCHAR(8) NOT NULL CHECK (status IN ('PRESENT', 'LATE', 'HALF_DAY', 'ABSENT')),
    in_at TIME,
    out_at TIME,
    note VARCHAR(200) NOT NULL DEFAULT '',
    source VARCHAR(6) NOT NULL DEFAULT 'OFFICE' CHECK (source IN ('OFFICE', 'SELF')),
    marked_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, person_type, person_id, day)
);
CREATE INDEX IF NOT EXISTS hr_attendance_by_day ON hr_attendance (institution_id, day);

ALTER TABLE hr_payslips ADD COLUMN IF NOT EXISTS absent_days NUMERIC(4,1) NOT NULL DEFAULT 0;
ALTER TABLE hr_payslips ADD COLUMN IF NOT EXISTS absence_deduction NUMERIC(12,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS hr_review_cycles (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    from_on DATE NOT NULL,
    to_on DATE NOT NULL,
    due_on DATE NOT NULL,
    -- [{id, name, weight}], the weights adding up to 100.
    criteria JSONB NOT NULL,
    status VARCHAR(6) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'CLOSED')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_review_cycles_by_tenant ON hr_review_cycles (institution_id);

CREATE TABLE IF NOT EXISTS hr_reviews (
    id VARCHAR(64) PRIMARY KEY,
    cycle_id VARCHAR(64) NOT NULL REFERENCES hr_review_cycles(id) ON DELETE CASCADE,
    person_type VARCHAR(10) NOT NULL CHECK (person_type IN ('TEACHER', 'STAFF')),
    person_id VARCHAR(64) NOT NULL,
    reviewer_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE SET NULL,
    self_scores JSONB,
    self_text VARCHAR(4000) NOT NULL DEFAULT '',
    self_at TIMESTAMP WITH TIME ZONE,
    -- SELF: waits for the person. REVIEW: waits for the reviewer.
    status VARCHAR(6) NOT NULL DEFAULT 'SELF' CHECK (status IN ('SELF', 'REVIEW', 'DONE')),
    scores JSONB,
    score NUMERIC(3,2),
    strengths VARCHAR(3000) NOT NULL DEFAULT '',
    improve VARCHAR(3000) NOT NULL DEFAULT '',
    done_at TIMESTAMP WITH TIME ZONE,
    seen_at TIMESTAMP WITH TIME ZONE,
    answer VARCHAR(2000) NOT NULL DEFAULT '',
    UNIQUE (cycle_id, person_type, person_id)
);
CREATE INDEX IF NOT EXISTS hr_reviews_by_reviewer ON hr_reviews (reviewer_id);

CREATE TABLE IF NOT EXISTS hr_career_changes (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    person_type VARCHAR(10) NOT NULL CHECK (person_type IN ('TEACHER', 'STAFF')),
    person_id VARCHAR(64) NOT NULL,
    kind VARCHAR(10) NOT NULL CHECK (kind IN ('PROMOTION', 'INCREMENT', 'TRANSFER', 'OTHER')),
    from_designation VARCHAR(100) NOT NULL DEFAULT '',
    to_designation VARCHAR(100) NOT NULL DEFAULT '',
    from_department VARCHAR(100) NOT NULL DEFAULT '',
    to_department VARCHAR(100) NOT NULL DEFAULT '',
    to_department_id VARCHAR(64) REFERENCES acad_departments(id) ON DELETE SET NULL,
    from_basic NUMERIC(12,2),
    to_basic NUMERIC(12,2),
    -- House rent and medical keep their share of the basic pay.
    keep_share BOOLEAN NOT NULL DEFAULT TRUE,
    effective_on DATE NOT NULL,
    reason VARCHAR(1000) NOT NULL DEFAULT '',
    status VARCHAR(9) NOT NULL DEFAULT 'PROPOSED' CHECK (status IN ('PROPOSED', 'APPROVED', 'REJECTED', 'CANCELLED', 'DONE')),
    proposed_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_by VARCHAR(255) NOT NULL DEFAULT '',
    decided_at TIMESTAMP WITH TIME ZONE,
    decision_note VARCHAR(500) NOT NULL DEFAULT '',
    applied_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_career_by_person ON hr_career_changes (institution_id, person_type, person_id);

CREATE TABLE IF NOT EXISTS hr_vacancies (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(150) NOT NULL,
    person_type VARCHAR(10) NOT NULL DEFAULT 'STAFF' CHECK (person_type IN ('TEACHER', 'STAFF')),
    department VARCHAR(100) NOT NULL DEFAULT '',
    job_type VARCHAR(9) NOT NULL DEFAULT 'FULL_TIME',
    places INTEGER NOT NULL DEFAULT 1,
    description VARCHAR(6000) NOT NULL,
    requirements VARCHAR(6000) NOT NULL DEFAULT '',
    salary VARCHAR(120) NOT NULL DEFAULT '',
    closes_on DATE NOT NULL,
    status VARCHAR(6) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'OPEN', 'CLOSED')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_vacancies_by_tenant ON hr_vacancies (institution_id, status);

CREATE TABLE IF NOT EXISTS hr_candidates (
    id VARCHAR(64) PRIMARY KEY,
    vacancy_id VARCHAR(64) NOT NULL REFERENCES hr_vacancies(id) ON DELETE CASCADE,
    full_name VARCHAR(150) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(30),
    cover VARCHAR(4000) NOT NULL DEFAULT '',
    cv_name VARCHAR(200),
    cv_mime VARCHAR(120),
    cv BYTEA,
    stage VARCHAR(11) NOT NULL DEFAULT 'NEW' CHECK (stage IN ('NEW', 'SHORTLISTED', 'INTERVIEW', 'OFFERED', 'HIRED', 'REJECTED', 'WITHDRAWN')),
    interview_at TIMESTAMP WITH TIME ZONE,
    interview_place VARCHAR(300) NOT NULL DEFAULT '',
    hired_no VARCHAR(40),
    -- The fingerprint of the private link the candidate follows the application with.
    token_hash CHAR(64) NOT NULL UNIQUE,
    source VARCHAR(6) NOT NULL DEFAULT 'PUBLIC' CHECK (source IN ('PUBLIC', 'OFFICE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (vacancy_id, email)
);

CREATE TABLE IF NOT EXISTS hr_candidate_notes (
    id VARCHAR(64) PRIMARY KEY,
    candidate_id VARCHAR(64) NOT NULL REFERENCES hr_candidates(id) ON DELETE CASCADE,
    by_name VARCHAR(255) NOT NULL DEFAULT '',
    stage VARCHAR(11),
    score INTEGER,
    note VARCHAR(5000) NOT NULL DEFAULT '',
    emailed BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS hr_candidate_notes_by_candidate ON hr_candidate_notes (candidate_id);

-- ============================================================================================
-- Modules 24 and 30: reports people keep, with an address to read one from; imports of sheets.
-- ============================================================================================

CREATE TABLE IF NOT EXISTS rpt_saved (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    owner_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    title VARCHAR(120) NOT NULL,
    spec JSONB NOT NULL,
    is_shared BOOLEAN NOT NULL DEFAULT FALSE,
    -- The fingerprint of the key in the address Power BI reads; the key itself is never kept.
    feed_hash CHAR(64) UNIQUE,
    feed_seen_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS rpt_saved_by_tenant ON rpt_saved (institution_id);

CREATE TABLE IF NOT EXISTS imp_jobs (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,
    mode VARCHAR(6) NOT NULL CHECK (mode IN ('CREATE', 'UPDATE')),
    file_name VARCHAR(200) NOT NULL DEFAULT '',
    -- CHECKED: read and shown, nothing saved yet.
    state VARCHAR(7) NOT NULL DEFAULT 'CHECKED' CHECK (state IN ('CHECKED', 'RUNNING', 'DONE')),
    columns JSONB NOT NULL,
    rows JSONB NOT NULL,
    results JSONB NOT NULL DEFAULT '[]',
    total INTEGER NOT NULL DEFAULT 0,
    ready INTEGER NOT NULL DEFAULT 0,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS imp_jobs_by_tenant ON imp_jobs (institution_id, created_at DESC);

-- ============================================================================================
-- Module 25: Notification Center. Channels of an institution, what people connected, messages,
-- every single delivery, and alerts the system raises by itself.
-- ============================================================================================

-- A Telegram bot, a WhatsApp Business number or the key for browser push. The secret is encrypted.
CREATE TABLE IF NOT EXISTS ntf_channels (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    channel VARCHAR(10) NOT NULL CHECK (channel IN ('TELEGRAM', 'WHATSAPP', 'PUSH')),
    settings JSONB NOT NULL DEFAULT '{}',
    secret TEXT NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, channel)
);

-- A browser or a Telegram chat a person connected themselves.
CREATE TABLE IF NOT EXISTS ntf_links (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64) NOT NULL REFERENCES erp_users(id) ON DELETE CASCADE,
    channel VARCHAR(10) NOT NULL CHECK (channel IN ('TELEGRAM', 'PUSH')),
    address VARCHAR(1000) NOT NULL,
    keys JSONB NOT NULL DEFAULT '{}',
    label VARCHAR(100) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (channel, address)
);
CREATE INDEX IF NOT EXISTS ntf_links_by_user ON ntf_links (user_id);
CREATE TABLE IF NOT EXISTS ntf_codes (
    user_id VARCHAR(64) PRIMARY KEY REFERENCES erp_users(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code_hash CHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE TABLE IF NOT EXISTS ntf_messages (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    title VARCHAR(150) NOT NULL,
    body VARCHAR(4000) NOT NULL,
    link VARCHAR(300) NOT NULL DEFAULT '',
    channels TEXT[] NOT NULL,
    audience JSONB NOT NULL,
    audience_label VARCHAR(300) NOT NULL DEFAULT '',
    state VARCHAR(10) NOT NULL DEFAULT 'SCHEDULED' CHECK (state IN ('SCHEDULED', 'SENDING', 'DONE', 'CANCELLED')),
    send_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    -- A repeating message stays SCHEDULED; every turn sends a copy of it.
    repeat VARCHAR(8) NOT NULL DEFAULT 'NONE' CHECK (repeat IN ('NONE', 'DAILY', 'WEEKLY', 'MONTHLY')),
    repeat_until DATE,
    source VARCHAR(6) NOT NULL DEFAULT 'PERSON' CHECK (source IN ('PERSON', 'ALERT')),
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS ntf_messages_by_tenant ON ntf_messages (institution_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ntf_messages_due ON ntf_messages (send_at) WHERE state = 'SCHEDULED';

CREATE TABLE IF NOT EXISTS ntf_deliveries (
    id VARCHAR(64) PRIMARY KEY,
    message_id VARCHAR(64) NOT NULL REFERENCES ntf_messages(id) ON DELETE CASCADE,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    user_id VARCHAR(64) REFERENCES erp_users(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL DEFAULT '',
    channel VARCHAR(10) NOT NULL,
    address VARCHAR(1000) NOT NULL DEFAULT '',
    status VARCHAR(8) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED')),
    note VARCHAR(300) NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    due_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    sent_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ntf_deliveries_by_message ON ntf_deliveries (message_id);
CREATE INDEX IF NOT EXISTS ntf_deliveries_due ON ntf_deliveries (due_at) WHERE status IN ('PENDING', 'SENDING');
CREATE INDEX IF NOT EXISTS ntf_deliveries_by_tenant ON ntf_deliveries (institution_id, created_at DESC);

CREATE TABLE IF NOT EXISTS ntf_alert_rules (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,
    is_on BOOLEAN NOT NULL DEFAULT FALSE,
    threshold NUMERIC(6,1) NOT NULL DEFAULT 0,
    tell TEXT[] NOT NULL,
    channels TEXT[] NOT NULL,
    -- A student is not reported again for the same thing within these days.
    quiet_days INTEGER NOT NULL DEFAULT 14 CHECK (quiet_days BETWEEN 1 AND 90),
    last_run_on DATE,
    last_found INTEGER,
    problem VARCHAR(300) NOT NULL DEFAULT '',
    PRIMARY KEY (institution_id, kind)
);
CREATE TABLE IF NOT EXISTS ntf_alert_log (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,
    detail VARCHAR(200) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ntf_alert_log_by_student ON ntf_alert_log (student_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS ntf_alert_log_by_tenant ON ntf_alert_log (institution_id, created_at DESC);

-- ======================================================================
-- AI Analytics (Module 23): what people answered to a piece of advice. The
-- advice itself is worked out again each time from the records.
-- ======================================================================
CREATE TABLE IF NOT EXISTS ai_advice_marks (
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    advice_key VARCHAR(250) NOT NULL,
    state VARCHAR(5) NOT NULL CHECK (state IN ('DONE', 'LATER')),
    until_on DATE NOT NULL,
    note VARCHAR(300) NOT NULL DEFAULT '',
    marked_by VARCHAR(255) NOT NULL DEFAULT '',
    marked_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    PRIMARY KEY (institution_id, advice_key)
);

-- ======================================================================
-- Campuses and faculties (Module 2). A department may belong to a faculty
-- and a campus; a section may be taught at another campus than its
-- department's.
-- ======================================================================
CREATE TABLE IF NOT EXISTS inst_campuses (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    name VARCHAR(150) NOT NULL,
    address VARCHAR(500) NOT NULL DEFAULT '',
    lat NUMERIC(9,6) CHECK (lat BETWEEN -90 AND 90),
    lng NUMERIC(9,6) CHECK (lng BETWEEN -180 AND 180),
    phone VARCHAR(30) NOT NULL DEFAULT '',
    in_charge VARCHAR(150) NOT NULL DEFAULT '',
    is_main BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CHECK ((lat IS NULL) = (lng IS NULL)),
    CONSTRAINT inst_campuses_code UNIQUE (institution_id, code)
);
CREATE UNIQUE INDEX IF NOT EXISTS inst_campuses_one_main ON inst_campuses (institution_id) WHERE is_main;

CREATE TABLE IF NOT EXISTS inst_faculties (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    code VARCHAR(20) NOT NULL,
    name VARCHAR(150) NOT NULL,
    dean_id VARCHAR(64) REFERENCES acad_teachers(id) ON DELETE SET NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT inst_faculties_code UNIQUE (institution_id, code)
);

ALTER TABLE acad_departments ADD COLUMN IF NOT EXISTS faculty_id VARCHAR(64) REFERENCES inst_faculties(id) ON DELETE SET NULL;
ALTER TABLE acad_departments ADD COLUMN IF NOT EXISTS campus_id VARCHAR(64) REFERENCES inst_campuses(id) ON DELETE SET NULL;
ALTER TABLE acad_sections ADD COLUMN IF NOT EXISTS campus_id VARCHAR(64) REFERENCES inst_campuses(id) ON DELETE SET NULL;
ALTER TABLE acad_sections ADD COLUMN IF NOT EXISTS shift VARCHAR(10) NOT NULL DEFAULT '' CHECK (shift IN ('', 'MORNING', 'DAY', 'EVENING'));
ALTER TABLE acad_courses ADD COLUMN IF NOT EXISTS prerequisite_id VARCHAR(64) REFERENCES acad_courses(id) ON DELETE SET NULL;
ALTER TABLE acad_courses ADD COLUMN IF NOT EXISTS outcome VARCHAR(2000) NOT NULL DEFAULT '';

-- ======================================================================
-- Student ID cards (Module 3). One good card per student; a lost or
-- replaced card keeps its row, so its QR code says it is no longer good.
-- ======================================================================
CREATE TABLE IF NOT EXISTS idc_designs (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    layout VARCHAR(9) NOT NULL DEFAULT 'LANDSCAPE' CHECK (layout IN ('LANDSCAPE', 'PORTRAIT')),
    colour CHAR(7) NOT NULL DEFAULT '#1e3a8a',
    show_qr BOOLEAN NOT NULL DEFAULT TRUE,
    show_barcode BOOLEAN NOT NULL DEFAULT TRUE,
    show_blood BOOLEAN NOT NULL DEFAULT FALSE,
    show_guardian BOOLEAN NOT NULL DEFAULT FALSE,
    back_text VARCHAR(400) NOT NULL DEFAULT '',
    signer_name VARCHAR(150) NOT NULL DEFAULT '',
    signer_title VARCHAR(150) NOT NULL DEFAULT '',
    valid_months INTEGER NOT NULL DEFAULT 12 CHECK (valid_months BETWEEN 1 AND 84),
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idc_cards (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    -- 1 for the first card, then 2, 3 for each new one.
    copy_no INTEGER NOT NULL CHECK (copy_no >= 1),
    token VARCHAR(32) NOT NULL UNIQUE,
    -- The number of an RFID or NFC chip in the card, when it has one.
    chip_no VARCHAR(64),
    status VARCHAR(10) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'LOST', 'REPLACED', 'CANCELLED')),
    issued_on DATE NOT NULL,
    valid_until DATE NOT NULL,
    request_id VARCHAR(64) REFERENCES student_requests(id) ON DELETE SET NULL,
    printed_at TIMESTAMP WITH TIME ZONE,
    handed_at TIMESTAMP WITH TIME ZONE,
    closed_at TIMESTAMP WITH TIME ZONE,
    note VARCHAR(300) NOT NULL DEFAULT '',
    issued_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    UNIQUE (student_id, copy_no)
);
CREATE UNIQUE INDEX IF NOT EXISTS idc_cards_one_good ON idc_cards (student_id) WHERE status = 'ISSUED';
CREATE UNIQUE INDEX IF NOT EXISTS idc_cards_chip ON idc_cards (institution_id, chip_no) WHERE status = 'ISSUED' AND chip_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idc_cards_by_tenant ON idc_cards (institution_id, status, valid_until);

-- ======================================================================
-- Teachers' workload limits and students' feedback (Module 4). Who has
-- answered is kept apart from what was answered: a paper has no student,
-- account or time on it.
-- ======================================================================
CREATE TABLE IF NOT EXISTS tch_load_limits (
    institution_id VARCHAR(64) PRIMARY KEY REFERENCES erp_tenants(id) ON DELETE CASCADE,
    max_hours NUMERIC(4,1) NOT NULL DEFAULT 20 CHECK (max_hours BETWEEN 1 AND 60),
    max_credits NUMERIC(4,1) NOT NULL DEFAULT 18 CHECK (max_credits BETWEEN 1 AND 60),
    updated_by VARCHAR(255) NOT NULL DEFAULT '',
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tch_feedback_rounds (
    id VARCHAR(64) PRIMARY KEY,
    institution_id VARCHAR(64) NOT NULL REFERENCES erp_tenants(id) ON DELETE CASCADE,
    session_id VARCHAR(64) NOT NULL REFERENCES acad_sessions(id) ON DELETE CASCADE,
    name VARCHAR(150) NOT NULL,
    -- [{id, text, kind: RATING | TEXT}]
    questions JSONB NOT NULL,
    closes_on DATE NOT NULL,
    closed_at TIMESTAMP WITH TIME ZONE,
    -- From then on each teacher sees the answers about their own classes.
    shared_at TIMESTAMP WITH TIME ZONE,
    created_by VARCHAR(255) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS tch_feedback_rounds_by_tenant ON tch_feedback_rounds (institution_id, created_at DESC);

CREATE TABLE IF NOT EXISTS tch_feedback_roll (
    round_id VARCHAR(64) NOT NULL REFERENCES tch_feedback_rounds(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    student_id VARCHAR(64) NOT NULL REFERENCES acad_students(id) ON DELETE CASCADE,
    has_answered BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (round_id, class_id, student_id)
);
CREATE INDEX IF NOT EXISTS tch_feedback_roll_by_student ON tch_feedback_roll (student_id);

CREATE TABLE IF NOT EXISTS tch_feedback_papers (
    id UUID PRIMARY KEY,
    round_id VARCHAR(64) NOT NULL REFERENCES tch_feedback_rounds(id) ON DELETE CASCADE,
    class_id VARCHAR(64) NOT NULL REFERENCES acad_classes(id) ON DELETE CASCADE,
    -- The teacher when it was answered; a class may change teacher later.
    teacher_id VARCHAR(64) NOT NULL REFERENCES acad_teachers(id) ON DELETE CASCADE,
    ratings JSONB NOT NULL,
    texts JSONB NOT NULL,
    -- Comments taken out because they insult someone.
    is_hidden BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS tch_feedback_papers_by_class ON tch_feedback_papers (round_id, class_id);
CREATE INDEX IF NOT EXISTS tch_feedback_papers_by_teacher ON tch_feedback_papers (teacher_id);
