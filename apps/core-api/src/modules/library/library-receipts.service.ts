import PDFDocument from "pdfkit";
import { postgresService } from "../../database/postgres";
import { toIso, toMoney } from "../hostel/hostel.common";
import { fail } from "../academics/academics.common";
import { BorrowerType } from "./library.common";
import QRCode from "qrcode";

// Receipts as PDF: a return receipt for a book that came back (when it was taken, due and returned,
// days late, the fine and how it was settled), and a receipt for fines paid online with bKash.

const taka = (value: number) => `BDT ${value.toFixed(2)}`;
const dhaka = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Dhaka", dateStyle: "medium", timeStyle: "short" }) : "-");
const FINE_TEXT: Record<string, string> = { NONE: "No fine", DUE: "Unpaid", PAID: "Paid", WAIVED: "Waived", INVOICED: "Sent to the fee account" };

const qrPng = (value: string) => QRCode.toBuffer(value, { errorCorrectionLevel: "M", margin: 1, width: 200 });

const render = (title: string, heading: string, subtitle: string, rows: [string, string][], notes: string[], qr: Buffer | null) =>
  new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A5", margin: 40, info: { Title: title } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.font("Helvetica-Bold").fontSize(16).fillColor("#0f172a").text(heading, { width: 260 });
    doc.moveDown(0.2).font("Helvetica").fontSize(11).fillColor("#475569").text(subtitle, { width: 260 });
    // The ticket's QR, so the receipt can be scanned at the desk.
    if (qr) doc.image(qr, 310, 34, { width: 70, height: 70 });
    doc.moveDown(1);
    if (qr) doc.y = Math.max(doc.y, 112);
    doc.moveTo(40, doc.y).lineTo(380, doc.y).strokeColor("#cbd5e1").stroke();
    doc.moveDown(0.6);
    for (const [label, value] of rows) {
      const y = doc.y;
      doc.font("Helvetica").fontSize(9.5).fillColor("#64748b").text(label, 40, y, { width: 120 });
      doc.font("Helvetica-Bold").fillColor("#0f172a").text(value || "-", 165, y, { width: 215 });
      doc.moveDown(0.45);
    }
    doc.moveDown(0.8);
    for (const note of notes) doc.font("Helvetica").fontSize(8.5).fillColor("#475569").text(note, 40, doc.y, { width: 340 }).moveDown(0.3);
    doc.moveDown(0.8).fontSize(8).fillColor("#94a3b8").text(`Printed ${dhaka(new Date().toISOString())}. Made by the library system; no signature is needed.`, 40, doc.y, { width: 340 });
    doc.end();
  });

export const receiptsService = {
  // A returned book's receipt. With `owner`, only that reader's own loan.
  async returnReceipt(institutionId: string, loanId: string, owner?: { type: BorrowerType; id: string }) {
    const { rows } = await postgresService.query(
      `SELECT l.*, b.title, b.author, c.accession_no, t.name AS institution, p.receipt_no AS online_receipt
       FROM lib_loans l JOIN lib_books b ON b.id = l.book_id LEFT JOIN lib_copies c ON c.id = l.copy_id JOIN erp_tenants t ON t.id = l.institution_id
       LEFT JOIN lib_fine_payments p ON p.institution_id = l.institution_id AND p.status = 'Completed' AND l.id = ANY(p.loan_ids)
       WHERE l.institution_id = $1 AND l.id = $2`, [institutionId, loanId]);
    const loan = rows[0];
    if (!loan || (owner && (loan.borrower_type !== owner.type || loan.borrower_id !== owner.id))) fail(404, "Loan not found.");
    if (!loan.returned_on) fail(409, "This book has not been returned yet.");
    const late = Math.max(0, Math.round((Date.parse(`${loan.returned_on}T00:00:00Z`) - Date.parse(`${loan.due_on}T00:00:00Z`)) / 86_400_000));
    const fine = toMoney(loan.fine_amount);
    const receiptNo = `RR-${loan.ticket_no || String(loan.id).slice(0, 8).toUpperCase()}`;
    const lost = loan.outcome === "LOST";
    const rows2: [string, string][] = [
      ["Receipt no.", receiptNo],
      ["Ticket", loan.ticket_no || "-"],
      ["Reader", `${loan.borrower_name} (${loan.borrower_no})`],
      ["Book", `${loan.title}${loan.author ? ` - ${loan.author}` : ""}`],
      ["Copy", loan.accession_no || "-"],
      ["Taken on", loan.issued_on],
      ["Due on", loan.due_on],
      [lost ? "Reported lost on" : "Returned on", loan.returned_on],
      ["Days late", lost ? "-" : late ? `${late}` : "On time"],
      ["Late fine", taka(toMoney(loan.late_fine))],
      ["Damage / loss charge", toMoney(loan.extra_charge) ? `${taka(toMoney(loan.extra_charge))}${loan.charge_note ? ` (${loan.charge_note})` : ""}` : "-"],
      ["Total fine", fine ? taka(fine) : "None"],
      ["Fine status", fine ? FINE_TEXT[loan.fine_status] || loan.fine_status : "No fine"],
      ...(loan.fine_status === "PAID" && loan.fine_payment_ref ? [["Paid with", `bKash ${loan.fine_payment_ref}${loan.online_receipt ? `, receipt ${loan.online_receipt}` : ""}`] as [string, string]] : []),
      ["Taken back by", loan.returned_by || "-"],
    ];
    const notes = loan.fine_status === "DUE" ? ["The fine is unpaid. Pay it at the library desk or online from your library page; borrowing is blocked until then."] : [];
    const content = await render(`Return receipt ${receiptNo}`, `${loan.institution} Library`, lost ? "Lost book receipt" : "Book return receipt", rows2, notes,
      loan.ticket_no ? await qrPng(loan.ticket_no) : null);
    return { fileName: `return-receipt-${receiptNo}.pdf`, mimeType: "application/pdf", content };
  },

  // The receipt of fines paid online.
  async paymentReceipt(row: any) {
    if (row.status !== "Completed") fail(409, "This payment is not completed.");
    const [{ rows: fines }, { rows: tenant }] = await Promise.all([
      postgresService.query("SELECT b.title, l.fine_amount, l.ticket_no FROM lib_loans l JOIN lib_books b ON b.id = l.book_id WHERE l.id = ANY($1) ORDER BY b.title", [row.loan_ids]),
      postgresService.query("SELECT name FROM erp_tenants WHERE id = $1", [row.institution_id]),
    ]);
    const rows: [string, string][] = [
      ["Receipt no.", row.receipt_no],
      ["Reader", `${row.borrower_name} (${row.borrower_no})`],
      ...fines.map((fine: any, index: number) => [`Fine ${index + 1}`, `${fine.title}${fine.ticket_no ? ` (${fine.ticket_no})` : ""}: ${taka(toMoney(fine.fine_amount))}`] as [string, string]),
      ["Total paid", taka(toMoney(row.amount))],
      ["Method", `bKash${row.environment === "sandbox" ? " (sandbox test)" : ""}`],
      ["bKash transaction", row.trx_id],
      ["Paid at", dhaka(toIso(row.completed_at))],
    ];
    const content = await render(`Fine receipt ${row.receipt_no}`, `${tenant[0]?.name || "Library"} Library`, "Library fine payment receipt", rows,
      row.environment === "sandbox" ? ["This was a bKash sandbox (test) payment: no real money moved."] : [], null);
    return { fileName: `fine-receipt-${row.receipt_no}.pdf`, mimeType: "application/pdf", content };
  },
};
