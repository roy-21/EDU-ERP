"use client";

import { publicEngagement } from "@/lib/libraryApi";
import { BookEngagement } from "@/components/erp/BookEngagement";

// Live reader counts, ratings and reviews on the public page of an open-access item.
export default function PublicReaders({ id }) {
  return <BookEngagement api={publicEngagement} kind="DIGITAL" id={id} />;
}
