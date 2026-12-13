import { postgresService } from "../../database/postgres";
import { newId } from "../hostel/hostel.common";
import { Actor, audit } from "../identity/identity.service";
import { fail, inTx, oneOf, text } from "../academics/academics.common";
import { bookImagesOf } from "./library.service";

// Pictures of a printed title: the cover, the back, the title page, the contents (index) pages, a
// sample page. At most MAX_BOOK_IMAGES per title, each a JPG, PNG or WebP of at most
// MAX_BOOK_IMAGE bytes (the type is read from the bytes, never from the name). They are served only
// to signed-in readers who may see the title.

export const MAX_BOOK_IMAGES = 5;
export const MAX_BOOK_IMAGE = Number(process.env.LIBRARY_MAX_IMAGE_MB || 5) * 1024 * 1024;
export const IMAGE_KINDS = ["COVER", "BACK_COVER", "TITLE_PAGE", "CONTENTS", "SAMPLE_PAGE", "OTHER"] as const;

const imageTypeOf = (content: Buffer) => {
  if (content.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "image/jpeg";
  if (content.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (content.subarray(0, 4).toString("latin1") === "RIFF" && content.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
};

const lockBook = async (tx: any, institutionId: string, bookId: string) => {
  const book = (await tx.query("SELECT id, title FROM lib_books WHERE institution_id = $1 AND id = $2 FOR UPDATE", [institutionId, bookId])).rows[0];
  if (!book) fail(404, "Book not found.");
  return book as { id: string; title: string };
};

// Only one cover per title: a new cover turns the old one into "other".
const freeCover = (tx: any, bookId: string, exceptId = "") =>
  tx.query("UPDATE lib_book_images SET kind = 'OTHER' WHERE book_id = $1 AND kind = 'COVER' AND id <> $2", [bookId, exceptId]);

export const bookImagesService = {
  async add(actor: Actor, bookId: string, content: unknown, options: { kind?: unknown; caption?: unknown } = {}) {
    if (!Buffer.isBuffer(content) || content.length === 0) fail(400, "The picture is empty.");
    const bytes = content as Buffer;
    if (bytes.length > MAX_BOOK_IMAGE) fail(413, `A picture must be ${Math.round(MAX_BOOK_IMAGE / 1048576)} MB or smaller.`);
    const mime = imageTypeOf(bytes);
    if (!mime) fail(400, "Upload a JPG, PNG or WebP picture.");
    const caption = text(options.caption, "Caption", 150);
    await inTx(async (tx) => {
      const book = await lockBook(tx, actor.institutionId, bookId);
      const { rows } = await tx.query("SELECT COUNT(*) AS n, COALESCE(MAX(position), -1) AS last FROM lib_book_images WHERE book_id = $1", [bookId]);
      const count = Number(rows[0].n);
      if (count >= MAX_BOOK_IMAGES) fail(409, `A book can have at most ${MAX_BOOK_IMAGES} pictures. Delete one first.`);
      // The first picture is the cover unless said otherwise.
      const kind = oneOf(options.kind, "Picture of", IMAGE_KINDS, count === 0 ? "COVER" : "OTHER");
      if (kind === "COVER") await freeCover(tx, bookId);
      await tx.query(
        `INSERT INTO lib_book_images (id, institution_id, book_id, kind, caption, position, mime_type, size_bytes, content, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [newId(), actor.institutionId, bookId, kind, caption, Number(rows[0].last) + 1, mime, bytes.length, bytes, actor.email]);
      await audit(tx, actor, "library.book.image.add", "book", bookId, `Added a picture (${kind.toLowerCase().replace(/_/g, " ")}) of "${book.title}".`);
    });
    return bookImagesOf(bookId);
  },

  // Change what a picture shows, or its caption.
  async update(actor: Actor, bookId: string, imageId: string, body: any) {
    await inTx(async (tx) => {
      await lockBook(tx, actor.institutionId, bookId);
      const image = (await tx.query("SELECT * FROM lib_book_images WHERE book_id = $1 AND id = $2", [bookId, imageId])).rows[0];
      if (!image) fail(404, "Picture not found.");
      const kind = body?.kind !== undefined ? oneOf(body.kind, "Picture of", IMAGE_KINDS) : image.kind;
      const caption = body?.caption !== undefined ? text(body.caption, "Caption", 150) : image.caption;
      if (kind === "COVER") await freeCover(tx, bookId, imageId);
      await tx.query("UPDATE lib_book_images SET kind = $3, caption = $4 WHERE book_id = $1 AND id = $2", [bookId, imageId, kind, caption]);
    });
    return bookImagesOf(bookId);
  },

  async remove(actor: Actor, bookId: string, imageId: string) {
    await inTx(async (tx) => {
      const book = await lockBook(tx, actor.institutionId, bookId);
      const { rowCount } = await tx.query("DELETE FROM lib_book_images WHERE book_id = $1 AND id = $2", [bookId, imageId]);
      if (!rowCount) fail(404, "Picture not found.");
      await audit(tx, actor, "library.book.image.delete", "book", bookId, `Deleted a picture of "${book.title}".`);
    });
    return bookImagesOf(bookId);
  },

  // The picture itself. The caller has already checked the reader may see the title.
  async file(bookId: string, imageId: string) {
    const row = (await postgresService.query("SELECT kind, mime_type, content FROM lib_book_images WHERE book_id = $1 AND id = $2", [bookId, imageId])).rows[0];
    if (!row) fail(404, "Picture not found.");
    const ext = row.mime_type === "image/png" ? "png" : row.mime_type === "image/webp" ? "webp" : "jpg";
    return { fileName: `${String(row.kind).toLowerCase()}.${ext}`, mimeType: row.mime_type as string, content: row.content as Buffer };
  },
};
